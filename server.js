require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });
const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || "local-dev-secret-change-me";
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "krikbuzz.db");
require("fs").mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS balls(id INTEGER PRIMARY KEY AUTOINCREMENT, match_id TEXT NOT NULL, innings INTEGER NOT NULL, over_no INTEGER NOT NULL, ball_no INTEGER NOT NULL, runs INTEGER NOT NULL, extra TEXT, wicket INTEGER DEFAULT 0, batter TEXT, bowler TEXT, commentary TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS predictions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, match_id TEXT NOT NULL, predicted_runs INTEGER NOT NULL, predicted_winner TEXT NOT NULL, points INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,match_id));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, user_name TEXT NOT NULL, match_id TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);
const q = {
  userByEmail: db.prepare("SELECT * FROM users WHERE email=?"),
  userById: db.prepare("SELECT id,name,email FROM users WHERE id=?"),
  createUser: db.prepare("INSERT INTO users(name,email,password) VALUES(?,?,?)"),
  addBall: db.prepare("INSERT INTO balls(match_id,innings,over_no,ball_no,runs,extra,wicket,batter,bowler,commentary) VALUES(?,?,?,?,?,?,?,?,?,?)"),
  balls: db.prepare("SELECT * FROM balls WHERE match_id=? ORDER BY id DESC LIMIT ?"),
  latestBall: db.prepare("SELECT * FROM balls WHERE match_id=? ORDER BY id DESC LIMIT 1"),
  addChat: db.prepare("INSERT INTO chat(user_id,user_name,match_id,message) VALUES(?,?,?,?)"),
  chat: db.prepare("SELECT id,user_name,message,created_at FROM chat WHERE match_id=? ORDER BY id DESC LIMIT 60"),
  prediction: db.prepare("INSERT INTO predictions(user_id,match_id,predicted_runs,predicted_winner) VALUES(?,?,?,?) ON CONFLICT(user_id,match_id) DO UPDATE SET predicted_runs=excluded.predicted_runs,predicted_winner=excluded.predicted_winner"),
  leaderboard: db.prepare("SELECT u.name, SUM(p.points) points, COUNT(*) predictions FROM predictions p JOIN users u ON u.id=p.user_id GROUP BY u.id ORDER BY points DESC, predictions DESC LIMIT 20"),
  predictions: db.prepare("SELECT * FROM predictions WHERE match_id=?")
};
const teams = ["India", "Australia"];
const batters = ["R. Sharma", "S. Gill", "V. Kohli", "S. Iyer", "K. Rahul", "H. Pandya"];
const bowlers = ["P. Cummins", "M. Starc", "J. Hazlewood", "A. Zampa"];
let state = { matchId:"demo", status:"LIVE", innings:1, over:0, ball:0, runs:0, wickets:0, target:null, batting:"India", bowling:"Australia", striker:0, nonStriker:1, bowler:0, recent:[], lastEvent:"Match is live. First ball coming up!", lastUpdated:new Date().toISOString() };
function tokenFor(user) { return jwt.sign({ id:user.id, name:user.name }, SECRET, { expiresIn:"14d" }); }
function auth(req,res,next) {
  const header = req.headers.authorization || "";
  try { req.user = jwt.verify(header.replace(/^Bearer\s+/i,""), SECRET); next(); }
  catch { res.status(401).json({error:"Please sign in to continue"}); }
}
function scorecard() {
  return { ...state, overs:`${state.over}.${state.ball}`, ballsRemaining:120-(state.over*6+state.ball), runRate: state.over+state.ball/6 ? +(state.runs/(state.over+state.ball/6)).toFixed(2) : 0, lastUpdated:new Date().toISOString() };
}
function commentaryFor(runs, wicket, extra) {
  if (wicket) return `OUT! A breakthrough for ${state.bowling}. The crowd erupts.`;
  if (extra) return `A ${extra.toLowerCase()} — the batting side keeps the scoreboard moving.`;
  if (runs===6) return "SIX! That has gone all the way. What a hit!";
  if (runs===4) return "FOUR! Finds the gap and races away to the boundary.";
  if (runs===0) return "A dot ball. Good discipline from the bowler.";
  return `${runs} run${runs===1?"":"s"} taken. Smart running between the wickets.`;
}
function nextBall() {
  if (state.over >= 20 || state.wickets >= 10) {
    if (state.innings===1) {
      state.target=state.runs+1; state.innings=2; state.over=0; state.ball=0; state.runs=0; state.wickets=0;
      [state.batting,state.bowling]=[state.bowling,state.batting]; state.lastEvent=`Innings break. ${state.batting} need ${state.target} to win.`;
    } else {
      const firstWon = state.runs >= state.target;
      state.status="RESULT"; state.lastEvent=firstWon?`${state.batting} win the demo match!`:`${state.bowling} win the demo match!`;
      setTimeout(resetMatch, 10000);
    }
  }
  if (state.status==="RESULT") { io.emit("match:result",scorecard()); return; }
  const roll=Math.random();
  let runs= roll<.34?0:roll<.57?1:roll<.68?2:roll<.72?3:roll<.88?4:roll<.96?6:0;
  let wicket=roll>=.96 && roll<.99 ? 1:0, extra=roll>=.99?"Wide":null;
  if (extra) runs=1;
  if (wicket) runs=0;
  const deliveryOver=state.over;
  const deliveryBall=state.ball+1;
  state.ball=deliveryBall;
  state.runs+=runs; state.wickets+=wicket;
  const batter=batters[state.striker%batters.length], bowler=bowlers[state.bowler%bowlers.length];
  if (runs%2===1) [state.striker,state.nonStriker]=[state.nonStriker,state.striker];
  if (wicket) state.striker=(state.striker+1)%batters.length;
  if (deliveryBall===6) { [state.striker,state.nonStriker]=[state.nonStriker,state.striker]; state.bowler++; state.over++; state.ball=0; }
  state.lastEvent=commentaryFor(runs,wicket,extra);
  const record={match_id:"demo",innings:state.innings,over_no:deliveryOver,ball_no:deliveryBall,runs,extra,wicket,batter,bowler,commentary:state.lastEvent};
  const info=q.addBall.run(record.match_id,record.innings,record.over_no,record.ball_no,runs,extra,wicket,batter,bowler,record.commentary);
  record.id=info.lastInsertRowid; record.created_at=new Date().toISOString();
  state.recent.unshift(record); state.recent=state.recent.slice(0,12);
  io.emit("ball:new",{ball:record,score:scorecard()});
  if (state.innings===2 && state.runs>=state.target) {
    state.status="RESULT"; state.lastEvent=`${state.batting} win the demo match!`; io.emit("match:result",scorecard()); setTimeout(resetMatch,10000);
  }
}
function resetMatch() {
  state={matchId:"demo",status:"LIVE",innings:1,over:0,ball:0,runs:0,wickets:0,target:null,batting:"India",bowling:"Australia",striker:0,nonStriker:1,bowler:0,recent:[],lastEvent:"A new demo match is underway.",lastUpdated:new Date().toISOString()};
  io.emit("match:reset",scorecard());
}
async function ai(prompt, system) {
  if (process.env.GEMINI_API_KEY) {
    try {
      const {GoogleGenerativeAI}=require("@google/generative-ai");
      const genAI=new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
      const model=genAI.getGenerativeModel({model:process.env.GEMINI_MODEL||"gemini-2.0-flash",systemInstruction:system});
      const result=await model.generateContent(prompt); return result.response.text();
    } catch(e) { console.error("Gemini fallback:",e.message); }
  }
  return null;
}
app.use(helmet({contentSecurityPolicy:false}));
app.use(cors()); app.use(express.json({limit:"20kb"}));
app.use("/api/",rateLimit({windowMs:60000,max:120}));
app.use(express.static(path.join(__dirname,"public")));
app.get("/api/health",(req,res)=>res.json({ok:true,service:"Krikbuzz Live",time:new Date().toISOString()}));
app.post("/api/auth/register",async(req,res)=>{
  const {name,email,password}=req.body||{};
  if(!name||!email||!password||password.length<8) return res.status(400).json({error:"Name, email and password (8+ characters) are required"});
  try { const info=q.createUser.run(name.trim().slice(0,40),email.toLowerCase().trim(),await bcrypt.hash(password,10)); const user=q.userById.get(info.lastInsertRowid); res.status(201).json({token:tokenFor(user),user}); }
  catch { res.status(409).json({error:"An account with this email already exists"}); }
});
app.post("/api/auth/login",async(req,res)=>{
  const {email,password}=req.body||{}, user=q.userByEmail.get((email||"").toLowerCase().trim());
  if(!user||!await bcrypt.compare(password||"",user.password)) return res.status(401).json({error:"Invalid email or password"});
  res.json({token:tokenFor(user),user:{id:user.id,name:user.name,email:user.email}});
});
app.get("/api/auth/me",auth,(req,res)=>res.json({user:q.userById.get(req.user.id)}));
app.get("/api/matches",(req,res)=>res.json([{id:"demo",...scorecard()}]));
app.get("/api/matches/:id",(req,res)=>req.params.id==="demo"?res.json(scorecard()):res.status(404).json({error:"Match not found"}));
app.get("/api/matches/:id/balls",(req,res)=>{
  if(req.params.id!=="demo") return res.status(404).json({error:"Match not found"});
  const rows=q.balls.all("demo",Math.min(Number(req.query.limit)||40,100)).reverse(); res.json(rows);
});
app.get("/api/matches/:id/commentary",(req,res)=>{
  if(req.params.id!=="demo") return res.status(404).json({error:"Match not found"});
  res.json(q.balls.all("demo",40).reverse());
});
app.post("/api/predictions",auth,(req,res)=>{
  const {predictedRuns,predictedWinner}=req.body||{};
  if(!Number.isInteger(Number(predictedRuns))||Number(predictedRuns)<0||Number(predictedRuns)>500||!["India","Australia"].includes(predictedWinner)) return res.status(400).json({error:"Enter a valid total and winner"});
  q.prediction.run(req.user.id,"demo",Number(predictedRuns),predictedWinner); res.json({ok:true,message:"Prediction saved"});
});
app.get("/api/leaderboard",(req,res)=>res.json(q.leaderboard.all()));
app.get("/api/chat",(req,res)=>res.json(q.chat.all("demo",60).reverse()));
app.post("/api/chat",auth,async(req,res)=>{
  let message=String(req.body?.message||"").trim();
  if(!message||message.length>300) return res.status(400).json({error:"Message must be 1–300 characters"});
  const moderated=await ai(message,"You moderate cricket fan chat. Reply only BLOCK if abusive, hateful, threatening or sexually explicit; otherwise ALLOW.");
  if(moderated&&moderated.trim().toUpperCase().startsWith("BLOCK")) return res.status(400).json({error:"This message was blocked by chat moderation"});
  const result=q.addChat.run(req.user.id,req.user.name,"demo",message);
  const item={id:result.lastInsertRowid,user_name:req.user.name,message,created_at:new Date().toISOString()};
  io.emit("chat:new",item); res.status(201).json(item);
});
app.post("/api/ask",async(req,res)=>{
  const question=String(req.body?.question||"").trim();
  if(!question||question.length>500) return res.status(400).json({error:"Ask a question up to 500 characters"});
  const context=JSON.stringify(scorecard())+" Recent balls: "+JSON.stringify(state.recent);
  const answer=await ai(`Match data: ${context}\nFan question: ${question}`,"You are Krikbuzz, a helpful cricket analyst. Answer based only on supplied live match data when discussing this match. If the data is insufficient, say so. Keep answers concise.");
  res.json({answer:answer||`Here is the live context: ${state.batting} are ${state.runs}/${state.wickets} after ${state.over}.${state.ball} overs. ${state.lastEvent} For deeper AI answers, add GEMINI_API_KEY to your environment.`});
});
io.on("connection",socket=>{
  socket.emit("match:snapshot",{score:scorecard(),balls:q.balls.all("demo",40).reverse(),chat:q.chat.all("demo",30).reverse()});
});
const interval=Math.max(1000,Number(process.env.DEMO_INTERVAL_MS)||3000);
setInterval(()=>{if(state.status==="LIVE")nextBall();},interval);
server.listen(PORT,()=>console.log(`Krikbuzz Live running on http://localhost:${PORT}`));
