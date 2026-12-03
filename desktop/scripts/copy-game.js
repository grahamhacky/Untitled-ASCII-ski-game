// Copies the built single-file game into the app.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', '..', 'web', 'dist', 'index.html');
const dir = path.join(__dirname, '..', 'game');
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(src, path.join(dir, 'index.html'));
console.log('game copied:', (fs.statSync(src).size / 1024).toFixed(0), 'KB');
