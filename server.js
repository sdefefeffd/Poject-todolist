require('dotenv').config();
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('./database');
const cron = require('node-cron');

const app = express();
const PORT = process.env.PORT || 3000;

// Настройка загрузки файлов
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, unique + '-' + file.originalname);
  }
});
const upload = multer({ storage: storage });

// Middleware для CSP (Content Security Policy)
app.use((req, res, next) => {
  // Устанавливаем безопасные заголовки CSP для корректной работы
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; " +
    "connect-src 'self' http://localhost:3000; " +
    "font-src 'self' data:; " +
    "frame-src 'none'; " +
    "object-src 'none'"
  );
  next();
});

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { 
    maxAge: 1000 * 60 * 60 * 24, // 24 часа
    secure: false, // для разработки на HTTP
    httpOnly: true,
    sameSite: 'lax'
  }
}));

// Авторизация middleware
function requireAuth(req, res, next) {
  if (req.session.userId) {
    next();
  } else {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

// --- Роуты авторизации ---
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  const bcrypt = require('bcrypt');
  const hashed = bcrypt.hashSync(password, 10);
  db.run('INSERT INTO users (username, password) VALUES (?, ?)', [username, hashed], function(err) {
    if (err) return res.status(400).json({ error: 'Username already exists' });
    res.json({ id: this.lastID, username });
  });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err || !user) return res.status(401).json({ error: 'Invalid credentials' });
    const bcrypt = require('bcrypt');
    if (bcrypt.compareSync(password, user.password)) {
      req.session.userId = user.id;
      req.session.username = user.username;
      res.json({ success: true, username: user.username });
    } else {
      res.status(401).json({ error: 'Invalid credentials' });
    }
  });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/check-auth', (req, res) => {
  if (req.session.userId) {
    res.json({ authenticated: true, username: req.session.username });
  } else {
    res.json({ authenticated: false });
  }
});

// --- API задач ---
app.get('/api/tasks', requireAuth, (req, res) => {
  const userId = req.session.userId;
  db.all('SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC', [userId], (err, tasks) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(tasks);
  });
});

app.post('/api/tasks', requireAuth, (req, res) => {
  const { parent_id, title, description, deadline, reminder_time } = req.body;
  const userId = req.session.userId;
  const created_at = new Date().toISOString();
  db.run(`INSERT INTO tasks (user_id, parent_id, title, description, deadline, reminder_time, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, parent_id || null, title, description, deadline || null, reminder_time || null, created_at],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: this.lastID, parent_id, title, description, deadline, reminder_time, completed: 0, created_at });
    });
});

app.put('/api/tasks/:id', requireAuth, (req, res) => {
  const { completed, title, description, deadline, reminder_time } = req.body;
  const taskId = req.params.id;
  let query = 'UPDATE tasks SET ';
  const params = [];
  if (completed !== undefined) {
    query += 'completed = ?, ';
    params.push(completed ? 1 : 0);
  }
  if (title !== undefined) {
    query += 'title = ?, ';
    params.push(title);
  }
  if (description !== undefined) {
    query += 'description = ?, ';
    params.push(description);
  }
  if (deadline !== undefined) {
    query += 'deadline = ?, ';
    params.push(deadline);
  }
  if (reminder_time !== undefined) {
    query += 'reminder_time = ?, ';
    params.push(reminder_time);
  }
  query = query.slice(0, -2) + ' WHERE id = ? AND user_id = ?';
  params.push(taskId, req.session.userId);
  db.run(query, params, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ updated: this.changes });
  });
});

app.delete('/api/tasks/:id', requireAuth, (req, res) => {
  const taskId = req.params.id;
  db.run('DELETE FROM tasks WHERE id = ? AND user_id = ?', [taskId, req.session.userId], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// --- API файлов ---
app.post('/api/tasks/:id/files', requireAuth, upload.single('file'), (req, res) => {
  const taskId = req.params.id;
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  db.run(`INSERT INTO files (task_id, filename, originalname, path) VALUES (?, ?, ?, ?)`,
    [taskId, req.file.filename, req.file.originalname, req.file.path],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ fileId: this.lastID, filename: req.file.filename, originalname: req.file.originalname });
    });
});

app.get('/api/tasks/:id/files', requireAuth, (req, res) => {
  const taskId = req.params.id;
  db.all('SELECT * FROM files WHERE task_id = ?', [taskId], (err, files) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(files);
  });
});

app.get('/api/files/:id/download', requireAuth, (req, res) => {
  const fileId = req.params.id;
  db.get('SELECT * FROM files WHERE id = ?', [fileId], (err, file) => {
    if (err || !file) return res.status(404).json({ error: 'File not found' });
    res.download(file.path, file.originalname);
  });
});

app.delete('/api/files/:id', requireAuth, (req, res) => {
  const fileId = req.params.id;
  db.get('SELECT path FROM files WHERE id = ?', [fileId], (err, file) => {
    if (err || !file) return res.status(404).json({ error: 'File not found' });
    fs.unlink(file.path, (unlinkErr) => {});
    db.run('DELETE FROM files WHERE id = ?', [fileId], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ deleted: this.changes });
    });
  });
});

// Перенаправление корневого пути на index.html
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Фоновый процесс напоминаний (каждую минуту)
cron.schedule('* * * * *', () => {
  const now = new Date();
  const nowStr = now.toISOString().slice(0, 19).replace('T', ' ');
  db.all(`SELECT t.*, u.username FROM tasks t JOIN users u ON t.user_id = u.id 
          WHERE t.reminder_time IS NOT NULL AND t.reminder_time <= ? AND t.completed = 0`, [nowStr], (err, tasks) => {
    if (err) return;
    tasks.forEach(task => {
      console.log(`[REMINDER] Task "${task.title}" for user ${task.username} at ${task.reminder_time}`);
    });
  });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});