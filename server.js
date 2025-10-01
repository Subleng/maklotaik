require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');
const session = require('express-session');

const app = express();
app.use(bodyParser.json());

const ENV_PATH = path.resolve(process.cwd(), '.env');
const USERS_FILE = path.resolve(process.cwd(), 'users.json');

// === SESSION ===
app.use(session({
  secret: process.env.SESSION_SECRET || "supersecret",
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
}));

// === LOAD & SAVE USERS ===
function loadUsers() {
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, JSON.stringify([
      { "username": "admin", "password": "admin123", "role": "admin" }
    ], null, 2));
  }
  return JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
}
function saveUsers(users) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

// === SMTP TRANSPORTER ===
let transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  tls: { rejectUnauthorized: false }
});

// === UPDATE ENV ===
function updateEnvFile(updates) {
  let data = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
  const lines = data.split("\n").filter(Boolean);
  const map = {};
  for (let line of lines) {
    const [k, ...rest] = line.split("=");
    if (k) map[k.trim()] = rest.join("=").trim();
  }
  for (const [k, v] of Object.entries(updates)) {
    map[k] = v;
    process.env[k] = v;
  }
  const newContent = Object.entries(map).map(([k, v]) => `${k}=${v}`).join("\n");
  fs.writeFileSync(ENV_PATH, newContent, "utf8");

  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    tls: { rejectUnauthorized: false }
  });
}

// === LOGIN ===
app.post("/login", (req, res) => {
  const { username, password } = req.body;
  const users = loadUsers();

  const user = users.find(u => u.username === username && u.password === password);
  if (user) {
    req.session.loggedIn = true;
    req.session.role = user.role;
    req.session.username = user.username;
    return res.json({ ok: true, role: user.role });
  }

  res.status(401).json({ error: "Username atau password salah" });
});

// === LOGOUT ===
app.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ ok: true });
  });
});

// === ROOT REDIRECT ===
app.get("/", (req, res) => {
  if (req.session.loggedIn) {
    return res.redirect("/index.html");
  }
  res.redirect("/login.html");
});

// === PROTEKSI HALAMAN ===
app.use((req, res, next) => {
  if (
    req.path === "/login.html" ||
    req.path.startsWith("/login") ||
    req.path.startsWith("/logout") ||
    req.path.match(/\.(css|js|jpg|jpeg|png|gif|svg|webp)$/i)
  ) {
    return next();
  }
  if (!req.session.loggedIn) {
    return res.redirect("/login.html");
  }
  if (req.path === "/update.html" && req.session.role !== "admin") {
    return res.redirect("/index.html");
  }
  if (req.path === "/users.html" && req.session.role !== "admin") {
    return res.redirect("/index.html");
  }
  next();
});

// === STATIC FILES ===
app.use(express.static('public'));

// === UPDATE ENV ENDPOINT ===
app.post("/update-env", (req, res) => {
  if (!req.session.loggedIn || req.session.role !== "admin") {
    return res.status(403).json({ error: "Akses ditolak" });
  }
  const { SMTP_USER, SMTP_PASS, FROM_EMAIL, TO_EMAIL } = req.body;
  if (!SMTP_USER || !SMTP_PASS || !FROM_EMAIL || !TO_EMAIL) {
    return res.status(400).json({ error: "Semua field wajib diisi" });
  }
  try {
    updateEnvFile({ SMTP_USER, SMTP_PASS, FROM_EMAIL, TO_EMAIL });
    res.json({ ok: true, message: "✅ Konfigurasi berhasil diupdate!" });
  } catch {
    res.status(500).json({ error: "❌ Gagal update .env" });
  }
});

// === SEND EMAIL ===
app.post("/send-email", async (req, res) => {
  if (!req.session.loggedIn) return res.status(403).json({ error: "Harus login" });
  const { number } = req.body;
  if (!number) return res.status(400).json({ error: "Nomor wajib diisi" });

  const message = `Bonjour WhatsApp... \nMon numéro est le +${number}`;

  try {
    await transporter.sendMail({
      from: process.env.FROM_EMAIL,
      to: process.env.TO_EMAIL,
      subject: "Vérification numéro WhatsApp",
      text: message
    });
    res.json({ ok: true, message: "✅ Email berhasil dikirim" });
  } catch {
    res.status(500).json({ error: "❌ Gagal mengirim email" });
  }
});

// === ADD USER (ADMIN ONLY) ===
app.post("/add-user", (req, res) => {
  if (!req.session.loggedIn || req.session.role !== "admin") {
    return res.status(403).json({ error: "Akses ditolak" });
  }

  const { username, password, role } = req.body;
  if (!username || !password || !role) {
    return res.status(400).json({ error: "Semua field wajib diisi" });
  }

  let users = loadUsers();
  if (users.find(u => u.username === username)) {
    return res.status(400).json({ error: "User sudah ada" });
  }

  users.push({ username, password, role });
  saveUsers(users);

  res.json({ ok: true, message: `✅ User ${username} berhasil ditambahkan!` });
});

// === START SERVER ===
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Server jalan di http://localhost:${PORT}`));
