const express = require('express');
const mysql = require('mysql2');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const fs = require('fs');

const app = express();

const db = mysql.createConnection({
    host: process.env.DB_HOST || 'mysql-sofia',
    user: process.env.DB_USER || 'sofia',
    password: process.env.DB_PASSWORD || 'sofia1234',
    database: process.env.DB_NAME || 'sofia',
    port: process.env.DB_PORT || 3306
});

db.connect((err) => {
    if (err) throw err;
    console.log('Connecté à la base de données MySQL !');
});

const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, Date.now() + '-' + Math.random().toString(36).slice(2) + ext);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => cb(null, /jpeg|jpg|png|webp/.test(file.mimetype))
});

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin1234';
const COOKIE_SECRET = process.env.SESSION_SECRET || 'sofia-secret-key';

function signToken(pass) {
    return crypto.createHmac('sha256', COOKIE_SECRET).update(pass).digest('hex');
}
function parseCookies(req) {
    const cookies = {};
    (req.headers.cookie || '').split(';').forEach(c => {
        const [k, v] = c.trim().split('=');
        if (k) cookies[k.trim()] = (v || '').trim();
    });
    return cookies;
}
function requireAdmin(req, res, next) {
    if (parseCookies(req).admin_auth === signToken(ADMIN_PASSWORD)) return next();
    res.redirect('/admin/login');
}

// --- API publique ---
app.post('/api/feedback', upload.single('photo'), (req, res) => {
    const { artist, date, rating, message, first_name, last_name } = req.body;
    const photo_url = req.file ? '/uploads/' + req.file.filename : null;
    db.query(
        "INSERT INTO feedbacks (artist, event_date, rating, message, first_name, last_name, photo_url) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [artist, date, rating, message, first_name || null, last_name || null, photo_url],
        (err) => {
            if (err) { console.error(err); return res.status(500).send("Erreur"); }
            res.status(200).json({ message: "Feedback reçu, merci !" });
        }
    );
});

app.get('/api/feedbacks', (req, res) => {
    db.query("SELECT * FROM feedbacks ORDER BY id DESC LIMIT 6", (err, results) => {
        if (err) throw err;
        res.json(results);
    });
});

// --- Panel Admin ---
app.get('/admin/login', (req, res) => {
    if (parseCookies(req).admin_auth === signToken(ADMIN_PASSWORD)) return res.redirect('/admin');
    res.send(`<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>Admin — Sofia</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@400;700;900&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0a0a0f;color:#fff;font-family:'Montserrat',sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
.box{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);border-radius:20px;padding:50px 40px;width:100%;max-width:400px}
h1{font-size:1.5rem;font-weight:900;margin-bottom:8px}h1 span{color:#ff3e60}
p{color:#555;font-size:0.8rem;margin-bottom:30px}
label{font-size:0.7rem;font-weight:800;color:#ff3e60;text-transform:uppercase;display:block;margin-bottom:6px}
input{width:100%;background:rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.1);border-radius:10px;padding:14px;color:#fff;font-size:0.9rem;margin-bottom:20px;font-family:inherit}
button{width:100%;padding:16px;background:#ff3e60;border:none;border-radius:10px;color:#fff;font-weight:900;font-size:0.9rem;cursor:pointer;letter-spacing:1px;font-family:inherit}
.error{background:rgba(255,62,96,0.15);border:1px solid #ff3e60;border-radius:10px;padding:12px;font-size:0.8rem;color:#ff3e60;margin-bottom:20px}
</style></head><body>
<div class="box">
  <h1>SOFIA <span>ADMIN</span></h1>
  <p>Accès réservé aux administrateurs</p>
  ${req.query.error ? '<div class="error">Mot de passe incorrect</div>' : ''}
  <form method="POST" action="/admin/login">
    <label>Mot de passe</label>
    <input type="password" name="password" placeholder="••••••••" required autofocus>
    <button type="submit">CONNEXION</button>
  </form>
</div></body></html>`);
});

app.post('/admin/login', (req, res) => {
    if (req.body.password === ADMIN_PASSWORD) {
        const token = signToken(ADMIN_PASSWORD);
        res.setHeader('Set-Cookie', `admin_auth=${token}; HttpOnly; Path=/; Max-Age=${8 * 3600}; SameSite=Strict`);
        res.redirect('/admin');
    } else {
        res.redirect('/admin/login?error=1');
    }
});

app.get('/admin/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'admin_auth=; HttpOnly; Path=/; Max-Age=0');
    res.redirect('/admin/login');
});

app.get('/admin', requireAdmin, (req, res) => {
    db.query("SELECT * FROM feedbacks ORDER BY id DESC", (err, feedbacks) => {
        if (err) throw err;
        db.query("SELECT COUNT(*) as total, AVG(rating) as avg_rating FROM feedbacks", (err2, stats) => {
            if (err2) throw err2;
            const total = stats[0].total;
            const avg = stats[0].avg_rating ? parseFloat(stats[0].avg_rating).toFixed(1) : '—';

            const rows = feedbacks.map(fb => {
                const date = new Date(fb.event_date).toLocaleDateString('fr-FR');
                const stars = '★'.repeat(Math.round(fb.rating / 2)) + '☆'.repeat(5 - Math.round(fb.rating / 2));
                const name = [fb.first_name, fb.last_name].filter(Boolean).join(' ') || '—';
                const photo = fb.photo_url ? `<a href="${fb.photo_url}" target="_blank"><img src="${fb.photo_url}" style="width:40px;height:40px;object-fit:cover;border-radius:6px;border:1px solid #333"></a>` : '—';
                return `<tr>
                  <td>${fb.id}</td>
                  <td><strong>${fb.artist}</strong><br><small style="color:#555">${name}</small></td>
                  <td>${date}</td>
                  <td><span class="stars">${stars}</span> <small>${fb.rating}/10</small></td>
                  <td class="msg">${fb.message || '<em>—</em>'}</td>
                  <td class="photo-col">${photo}</td>
                  <td class="action-col"><button class="del-btn" onclick="deleteFeedback(${fb.id})">Supprimer</button></td>
                </tr>`;
            }).join('');

            res.send(`<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>Admin Panel — Sofia</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@400;700;900&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0a0a0f;color:#fff;font-family:'Montserrat',sans-serif;min-height:100vh}
header{background:rgba(255,255,255,0.03);border-bottom:1px solid rgba(255,255,255,0.07);padding:16px 24px;display:flex;justify-content:space-between;align-items:center}
header h1{font-size:1.1rem;font-weight:900}header h1 span{color:#ff3e60}
.logout{color:#555;font-size:0.8rem;text-decoration:none}.logout:hover{color:#ff3e60}
.content{padding:24px}
.stats{display:flex;gap:16px;margin-bottom:32px;flex-wrap:wrap}
.stat-card{background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:20px 24px;flex:1;min-width:120px}
.stat-card .val{font-size:2rem;font-weight:900;color:#ff3e60}
.stat-card .lbl{font-size:0.65rem;color:#555;text-transform:uppercase;font-weight:700;margin-top:4px}
.table-wrap{background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:16px;overflow-x:auto;-webkit-overflow-scrolling:touch}
table{width:100%;border-collapse:collapse;min-width:500px}
th{padding:14px 16px;text-align:left;font-size:0.65rem;text-transform:uppercase;color:#555;border-bottom:1px solid rgba(255,255,255,0.07);white-space:nowrap}
td{padding:14px 16px;font-size:0.82rem;border-bottom:1px solid rgba(255,255,255,0.04);vertical-align:middle}
tr:last-child td{border-bottom:none}
tr:hover td{background:rgba(255,255,255,0.02)}
.stars{color:#ffb800}
.msg{max-width:220px;color:#aaa;font-size:0.78rem}
.photo-col{white-space:nowrap}
.action-col{white-space:nowrap}
.del-btn{background:rgba(255,62,96,0.15);border:1px solid rgba(255,62,96,0.4);color:#ff3e60;padding:6px 12px;border-radius:8px;cursor:pointer;font-size:0.72rem;font-weight:700;font-family:'Montserrat',sans-serif;transition:0.2s;white-space:nowrap}
.del-btn:hover{background:#ff3e60;color:#fff}
.empty{text-align:center;padding:60px;color:#333}
@media(max-width:600px){
  .content{padding:16px}
  .msg{display:none}
  .photo-col{display:none}
  th:nth-child(3){display:none}
  td:nth-child(3){display:none}
}
</style></head><body>
<header>
  <h1>SOFIA <span>ADMIN</span></h1>
  <a href="/admin/logout" class="logout">Déconnexion →</a>
</header>
<div class="content">
  <div class="stats">
    <div class="stat-card"><div class="val">${total}</div><div class="lbl">Avis total</div></div>
    <div class="stat-card"><div class="val">${avg}</div><div class="lbl">Note moyenne /10</div></div>
  </div>
  <div class="table-wrap">
    ${feedbacks.length === 0
        ? '<div class="empty">Aucun avis pour l\'instant.</div>'
        : `<table><thead><tr><th>#</th><th>Artiste / Nom</th><th>Date</th><th>Note</th><th>Message</th><th>Photo</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    }
  </div>
</div>
<script>
async function deleteFeedback(id){
  if(!confirm('Supprimer cet avis ?'))return;
  const r=await fetch('/api/admin/feedback/'+id,{method:'DELETE'});
  if(r.ok)location.reload();else alert('Erreur');
}
</script>
</body></html>`);
        });
    });
});

app.delete('/api/admin/feedback/:id', requireAdmin, (req, res) => {
    db.query("DELETE FROM feedbacks WHERE id = ?", [req.params.id], (err) => {
        if (err) return res.status(500).json({ error: 'Erreur' });
        res.json({ ok: true });
    });
});

const PORT = 3000;
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.listen(PORT, () => {
    console.log(`Serveur pro lancé sur http://localhost:${PORT}`);
});
