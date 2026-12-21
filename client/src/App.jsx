import { useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, NavLink, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { ArrowRight, BarChart3, Copy, Crown, Gauge, Keyboard, Lock, Play, Trophy, User, Zap } from "lucide-react";
import { Line, LineChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { createSocket } from "./socket";

const API = import.meta.env.VITE_SERVER_URL || "http://localhost:5000";

function clearStoredSession() {
  localStorage.removeItem("typerace-token");
  localStorage.removeItem("typerace-user");
  window.dispatchEvent(new Event("typerace-session-changed"));
}

function getStoredToken() {
  const token = localStorage.getItem("typerace-token");
  if (!token) return null;
  try {
    const payloadPart = token.split(".")[1];
    if (!payloadPart) throw new Error("Malformed token");
    const payload = JSON.parse(atob(payloadPart));
    if (!payload.exp || payload.exp * 1000 <= Date.now()) {
      clearStoredSession();
      return null;
    }
    return token;
  } catch {
    clearStoredSession();
    return null;
  }
}

function api(path, options = {}) {
  const token = getStoredToken();
  return fetch(`${API}/api/v1${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers }
  }).then(async (r) => {
    const body = await r.json();
    if (r.status === 401 && ["INVALID_TOKEN", "TOKEN_EXPIRED"].includes(body.error?.code)) {
      clearStoredSession();
    }
    if (!r.ok) throw new Error(body.error?.message || "Request failed");
    return body.data;
  });
}

function Shell({ children }) {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => {
    const token = getStoredToken();
    const userJson = token ? localStorage.getItem("typerace-user") : null;
    return userJson ? JSON.parse(userJson) : null;
  });
  useEffect(() => {
    const syncUser = () => {
      const token = getStoredToken();
      const userJson = token ? localStorage.getItem("typerace-user") : null;
      setUser(userJson ? JSON.parse(userJson) : null);
    };
    window.addEventListener("typerace-session-changed", syncUser);
    window.addEventListener("storage", syncUser);
    return () => {
      window.removeEventListener("typerace-session-changed", syncUser);
      window.removeEventListener("storage", syncUser);
    };
  }, []);
  const logout = async () => {
    clearStoredSession();
    navigate("/");
  };
  return <div className="app-shell">
    <header className="nav"><NavLink className="brand" to="/">TYPE<span>RACE</span></NavLink>
      <nav><NavLink to="/practice">Practice</NavLink><NavLink to="/leaderboard">Leaderboard</NavLink></nav>
      {user ? <button className="profile-button" onClick={logout}><User size={18}/><span>Logout</span></button> : <NavLink className="profile-button" to="/auth"><User size={18}/><span>Login</span></NavLink>}
    </header>
    {children}
  </div>;
}

function Home() {
  const navigate = useNavigate();
  const [mode, setMode] = useState("QUOTE");
  const [guestName, setGuestName] = useState("");
  const quickRace = async () => {
    let token = getStoredToken();
    if (!token) {
      const auth = await api("/auth/guest", { method: "POST", body: JSON.stringify({ nickname: guestName.trim() || "GuestRacer" }) });
      token = auth.accessToken;
      localStorage.setItem("typerace-token", token);
      localStorage.setItem("typerace-user", JSON.stringify(auth.user));
    }
    navigate("/race/public");
  };
  return <main className="home">
    <section className="hero">
      <div className="eyebrow"><Zap size={14}/> LIVE ARENA</div>
      <h1>Race the clock.<br/><em>Beat the pack.</em></h1>
      <p>Join a live room, chase your cleanest run, and prove every word on the server.</p>
      <div className="mode-row">{["QUOTE","CODE","HINGLISH","NUMBERS"].map((m) => <button key={m} className={mode === m ? "selected" : ""} onClick={() => setMode(m)}>{m}</button>)}</div>
      <input className="nickname" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Choose a guest nickname"/>
      <div className="hero-actions"><button className="primary" onClick={quickRace}><Play fill="currentColor" size={18}/> Quick race <ArrowRight size={18}/></button>
        <button className="secondary" onClick={() => navigate("/room/new")}><Lock size={17}/> Create room</button></div>
      <div className="status"><span></span><b>248</b> racers online</div>
    </section>
    <aside className="leader-card"><div className="card-heading"><span><Trophy size={18}/> TODAY'S BEST</span><button onClick={() => navigate("/leaderboard")}>View all</button></div>
      {[["01","N E H A","112 WPM"],["02","ARJUN","104 WPM"],["03","MAYA","96 WPM"],["04","ZOYA","91 WPM"],["05","KABIR","88 WPM"]].map((r) => <div className="leader-row" key={r[0]}><small>{r[0]}</small><b>{r[1]}</b><strong>{r[2]}</strong></div>)}
    </aside>
  </main>;
}

function RaceRoom() {
  const { roomId } = useParams();
  const [socket, setSocket] = useState(null);
  const [status, setStatus] = useState("WAITING");
  const [countdown, setCountdown] = useState("");
  const [text, setText] = useState("");
  const [typed, setTyped] = useState("");
  const [wrongPending, setWrongPending] = useState(false);
  const [players, setPlayers] = useState([]);
  const [result, setResult] = useState(null);
  const [results, setResults] = useState([]);
  const [offset, setOffset] = useState(0);
  const inputRef = useRef(null);
  const keyBuffer = useRef([]);
  const seq = useRef(0);
  const raceId = useRef(null);
  useEffect(() => {
    let s = null;
    let timer = null;
    const connect = async () => {
      let token = getStoredToken();
      if (!token) {
        try {
          const auth = await api("/auth/guest", { method: "POST", body: JSON.stringify({ nickname: "GuestRacer" }) });
          token = auth.accessToken;
          localStorage.setItem("typerace-token", token);
          localStorage.setItem("typerace-user", JSON.stringify(auth.user));
        } catch {
          return;
        }
      }
      s = createSocket(token);
      setSocket(s);
      s.on("connect", () => {
        if (roomId === "public") s.emit("room:quick", { mode: "QUOTE" });
        else s.emit("room:join", { code: roomId });
      });
      s.on("connect_error", () => {
        clearStoredSession();
        setStatus("AUTH_ERROR");
      });
      s.on("room:state", (data) => { setStatus(data.status); setPlayers(data.racers || []); });
      s.on("race:start", (data) => {
        raceId.current = data.raceId;
        setText(data.text);
        setTyped("");
        setWrongPending(false);
        setResult(null);
        setResults([]);
        setStatus("RUNNING");
        setTimeout(() => inputRef.current?.focus(), 0);
      });
      s.on("race:progress", setPlayers);
      s.on("race:result", setResult);
      s.on("race:results", (data) => setResults(data.results || []));
      let pings = 0;
      const ping = () => { if (pings++ < 5) s.emit("time:ping", { t0: Date.now() }); };
      s.on("time:pong", ({ t0, serverNow }) => { const rtt = Date.now() - t0; setOffset(serverNow - (t0 + rtt / 2)); });
      ping();
      timer = setInterval(ping, 150);
    };
    connect();
    return () => { if (timer) clearInterval(timer); if (s) s.close(); };
  }, [roomId]);
  useEffect(() => {
    if (status !== "COUNTDOWN") return;
    setCountdown("3");
    const timers = [setTimeout(() => setCountdown("2"), 1000), setTimeout(() => setCountdown("1"), 2000), setTimeout(() => setCountdown("GO"), 3000)];
    return () => timers.forEach(clearTimeout);
  }, [status]);
  useEffect(() => {
    if (!socket || status !== "RUNNING") return;
    const flush = () => {
      if (!keyBuffer.current.length || !raceId.current) return;
      socket.emit("race:keys", { raceId: raceId.current, seq: ++seq.current, keys: keyBuffer.current });
      keyBuffer.current = [];
    };
    const id = setInterval(() => {
      flush();
    }, 200);
    return () => clearInterval(id);
  }, [socket, status]);
  useEffect(() => {
    if (!socket || status !== "RUNNING") return;
    const onVisibility = () => {
      if (document.hidden) socket.emit("race:blur", { raceId: raceId.current });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [socket, status]);
  const handleKey = (e) => {
    if (!text || result) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (e.key === "Backspace") {
      if (wrongPending) setWrongPending(false);
      else setTyped((old) => old.slice(0, -1));
    } else if (e.key.length === 1) {
      if (wrongPending) return;
      if (e.key !== text[typed.length]) {
        setWrongPending(true);
      } else {
        const nextTyped = typed + e.key;
        setTyped(nextTyped);
        keyBuffer.current.push({ k: e.key, t: Date.now() + offset });
        if (nextTyped.length === text.length && socket && raceId.current) {
          socket.emit("race:keys", { raceId: raceId.current, seq: ++seq.current, keys: keyBuffer.current });
          keyBuffer.current = [];
        }
        return;
      }
    } else {
      return;
    }
    keyBuffer.current.push({ k: e.key, t: Date.now() + offset });
  };
  return <main className="race-page">
    <div className="race-head"><div><small>{roomId === "public" ? "PUBLIC ROOM" : "PRIVATE ROOM"}</small><b>#RACE-{players.length || 1}</b></div><div className="race-mode"><Gauge size={16}/> QUOTE · MEDIUM</div></div>
    <section className="track">
      {players.map((p, i) => <div className="lane" key={p.userId || i}><div className="racer-name"><span>{p.username || "Racer"}</span><b>{p.wpm || 0} WPM</b></div><div className="track-line"><div className="car" style={{ left: `${p.pos || 0}%`, transform: `translateX(-${p.pos || 0}%)` }}>🏎️</div></div></div>)}
    </section>
    {status === "WAITING" && roomId !== "public" && <button className="primary" onClick={() => socket?.emit("room:start", { code: roomId })}>Start private race</button>}
    {status === "COUNTDOWN" && <div className="countdown">{countdown}</div>}
    {status === "AUTH_ERROR" && <section className="result-card"><div><small>AUTHENTICATION</small><b className="danger">Session expired or invalid. Please log in again.</b></div></section>}
    {status === "RUNNING" && <section className="typing-card"><div className="typing-meta"><span>LIVE · <b>{typed.length}/{text.length}</b></span><span>{Math.round((typed.length / text.length) * 100)}%</span></div>
      <div className="typing-text" tabIndex={0} ref={inputRef} onKeyDown={handleKey} onPaste={(e) => {
        e.preventDefault();
        keyBuffer.current.push({ k: "__PASTE__", t: Date.now() + offset });
      }}>
        {[...text].map((char, i) => <span key={i} className={i < typed.length ? "correct" : i === typed.length && wrongPending ? "wrong" : i === typed.length ? "caret" : ""}>{i === typed.length && wrongPending ? "✕" : char}</span>)}
      </div>
      <div className="typing-footer"><span>SERVER VERIFIED</span><span>Backspace enabled</span></div>
    </section>}
    {result && <section className="result-card"><Crown size={28}/><div><small>YOUR RESULT</small><h2>{result.netWpm} <span>WPM</span></h2></div><div><small>ACCURACY</small><b>{result.acc}%</b></div><div><small>STATUS</small><b className={result.flagged ? "danger" : "verified"}>{result.flagged ? "FLAGGED" : "VERIFIED"}</b></div></section>}
    {results.length > 0 && <section className="table-card race-results"><h2>Race results</h2>{results.map((r) => <div className="table-row" key={r.userId}><b>#{r.place}</b><strong>{r.username}{r.userId === result?.userId ? " (you)" : ""}</strong><span>{r.netWpm} WPM</span><span>{r.acc}% acc {r.flagged ? " · FLAGGED" : ""}</span></div>)}</section>}
  </main>;
}

function Practice() {
  const [typed, setTyped] = useState("");
  const text = "Practice makes progress. Keep your eyes ahead, stay loose, and let your fingers find the rhythm.";
  return <main className="simple-page"><div className="page-title"><div><small>SOLO MODE</small><h1>Practice</h1></div><button className="primary" onClick={() => setTyped("")}>Restart</button></div>
    <section className="typing-card"><div className="typing-meta"><span>GHOST <b>92 WPM</b></span><span>{typed.length}/{text.length}</span></div><textarea autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={text.length}/><div className="typing-preview">{[...text].map((c,i)=><span key={i} className={i<typed.length?(typed[i]===c?"correct":"wrong"):i===typed.length?"caret":""}>{c}</span>)}</div></section>
  </main>;
}

function RoomNew() {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const createRoom = async () => {
    const token = getStoredToken();
    const userJson = token ? localStorage.getItem("typerace-user") : null;
    const user = userJson ? JSON.parse(userJson) : null;
    if (!user || user.role === "GUEST") {
      setError("Sign in as a racer to create a private room.");
      return;
    }
    try {
      const room = await api("/rooms", { method: "POST", body: "{}" });
      setCode(room.code);
    } catch (err) { setError(err.message); }
  };
  useEffect(() => { createRoom(); }, []);
  return <main className="simple-page"><div className="page-title"><div><small>PRIVATE ROOM</small><h1>Invite your racers</h1></div></div><section className="room-card"><label>Text mode<select defaultValue="QUOTE"><option>QUOTE</option><option>CODE</option><option>HINGLISH</option><option>NUMBERS</option></select></label><label>Players<select defaultValue="8"><option>2</option><option>4</option><option>6</option><option>8</option></select></label><div className="invite"><span>INVITE CODE</span><b>{code}</b><button onClick={() => { navigator.clipboard?.writeText(code); setCopied(true); }}><Copy size={16}/>{copied?"Copied":"Copy"}</button></div>{error&&<p className="danger">{error}</p>}<button className="primary" disabled={!code} onClick={() => navigate(`/race/${code}`)}>Start race</button></section></main>;
}
function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", email: "", password: "" });
  const [message, setMessage] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setMessage("");
    try {
      const path = mode === "login" ? "/auth/login" : "/auth/register";
      const body = mode === "login" ? { email: form.email, password: form.password } : form;
      const auth = await api(path, { method: "POST", body: JSON.stringify(body) });
      localStorage.setItem("typerace-token", auth.accessToken);
      localStorage.setItem("typerace-user", JSON.stringify(auth.user));
      navigate("/");
    } catch (err) {
      setMessage(err.message);
    }
  };
  return <main className="simple-page"><section className="room-card"><div className="tabs"><button className={mode==="login"?"selected":""} onClick={()=>setMode("login")}>Login</button><button className={mode==="signup"?"selected":""} onClick={()=>setMode("signup")}>Sign up</button></div><form onSubmit={submit}>{mode==="signup"&&<label>Username<input value={form.username} onChange={(e)=>setForm({...form,username:e.target.value})} minLength={3} required/></label>}<label>Email<input type="email" value={form.email} onChange={(e)=>setForm({...form,email:e.target.value})} required/></label><label>Password<input type="password" value={form.password} onChange={(e)=>setForm({...form,password:e.target.value})} minLength={8} required/></label>{message&&<p className="danger">{message}</p>}<button className="primary" type="submit">{mode==="login"?"Login":"Create account"}</button></form></section></main>;
}
function Leaderboard() {
  const [period,setPeriod]=useState("Daily");
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const periodKey = period === "All time" ? "all-time" : period.toLowerCase();
    api(`/leaderboard?period=${encodeURIComponent(periodKey)}`)
      .then((data) => { if (active) setRows(data.items || []); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [period]);
  return <main className="simple-page"><div className="page-title"><div><small>GLOBAL RANKINGS</small><h1>Leaderboard</h1></div></div><div className="tabs">{["Daily","Weekly","All time"].map(p=><button key={p} className={period===p?"selected":""} onClick={()=>setPeriod(p)}>{p}</button>)}</div><section className="table-card">{loading ? <div className="table-row">Loading results…</div> : error ? <div className="table-row danger">{error}</div> : rows.length ? rows.map((r) => <div className="table-row" key={r.userId}><b>{r.rank}</b><strong>{r.username}</strong><span>{r.wpm} WPM</span><span>{r.acc}% acc</span></div>) : <div className="table-row">No verified race results for this period yet.</div>}</section></main>;
}
function Profile() {
  const data=[61,68,64,72,78,75,82,88,84,92,104].map((v,i)=>({i,v}));
  return <main className="simple-page"><div className="profile-head"><div className="avatar">N</div><div><small>RACER PROFILE</small><h1>Neha</h1></div></div><section className="kpi-grid"><div><small>BEST WPM</small><b>112</b></div><div><small>AVG WPM</small><b>82</b></div><div><small>ACCURACY</small><b>97.4%</b></div><div><small>RACES</small><b>37</b></div></section><section className="chart-card"><h3>WPM TREND</h3><ResponsiveContainer width="100%" height={220}><LineChart data={data}><XAxis dataKey="i" hide/><YAxis/><Line type="monotone" dataKey="v" stroke="#facc15" strokeWidth={3} dot={false}/></LineChart></ResponsiveContainer></section></main>;
}
function Admin() {
  return <main className="simple-page"><div className="page-title"><div><small>CONTROL ROOM</small><h1>Admin</h1></div></div><div className="admin-grid"><section><h3>LIVE ROOMS</h3><div className="admin-stat"><b>248</b><span>racers online</span></div></section><section><h3>FLAG QUEUE</h3><div className="flag-row"><b>Arjun</b><span>SPEED_CEILING · LOW_VARIANCE</span><button>Review</button></div></section></div></main>;
}

export default function App() {
  return <BrowserRouter><Shell><Routes><Route path="/" element={<Home/>}/><Route path="/auth" element={<AuthPage/>}/><Route path="/race/:roomId" element={<RaceRoom/>}/><Route path="/practice" element={<Practice/>}/><Route path="/room/new" element={<RoomNew/>}/><Route path="/leaderboard" element={<Leaderboard/>}/><Route path="/u/:username" element={<Profile/>}/><Route path="/admin" element={<Admin/>}/><Route path="/texts/submit" element={<Practice/>}/></Routes></Shell></BrowserRouter>;
}
