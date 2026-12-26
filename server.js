const express = require('express');
const http = require('http');
const { spawn } = require('child_process');
const os = require('os');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(__dirname + '/public'));


let current = null;
const queue = [];
let nextId = 1;

// ຫາ IP ໃນວົງ LAN ເພື່ອໃຫ້ມືຖືເຂົ້າໄດ້
function lanIp() {
  if (process.env.HOST_IP) return process.env.HOST_IP;
  const list = Object.entries(os.networkInterfaces())
    .filter(([name]) => !/vEthernet|WSL|VMware|VirtualBox|docker|br-/i.test(name))
    .flatMap(([, addrs]) => addrs)
    .filter(a => a.family === 'IPv4' && !a.internal);
  return list.length ? list[0].address : 'localhost';
}
let guestUrl = `http://${lanIp()}:${PORT}`;

app.get('/qr', async (req, res) => {
  res.json({ url: guestUrl, image: await QRCode.toDataURL(guestUrl, { width: 320 }) });
});

// ດຶງ video ID ຈາກລິ້ງ YouTube ທຸກຮູບແບບ
function videoId(text) {
  try {
    const u = new URL(String(text).trim());
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.slice(1);
    else if (host === 'youtube.com') {
      id = u.searchParams.get('v') || (u.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/) || [])[2];
    }
    return /^[\w-]{11}$/.test(id || '') ? id : null;
  } catch { return null; }
}

const state = () => ({ current, queue });
const broadcast = () => io.emit('state', state());

// ກວດເພງຊ້ຳ: ທຽບດ້ວຍ video ID
function duplicateError(id) {
  if (current?.videoId === id) return 'ເພງນີ້ກຳລັງຫຼິ້ນຢູ່';
  if (queue.some(s => s.videoId === id)) return 'ເພງນີ້ຢູ່ໃນຄິວແລ້ວ';
  return null;
}

function playNext() {
  current = queue.shift() || null;
  broadcast();
}

io.on('connection', socket => {
  // ສະເພາະຄອມທີ່ເປີດເຊີບເວີເທົ່ານັ້ນທີ່ເປັນ Host ໄດ້
  // ຄົນທີ່ເຂົ້າຜ່ານ tunnel ກໍເປັນ 127.0.0.1 ຄືກັນ ຈຶ່ງຕ້ອງກວດ header
  const h = socket.handshake.headers;
  const isHost = !h['cf-connecting-ip'] && !h['x-forwarded-for'] &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.handshake.address);
  let lastAdd = 0;
  socket.emit('state', state());

  socket.on('add', async (link, reply) => {
    if (typeof reply !== 'function') return;
    const id = videoId(link);
    if (!id) return reply({ error: 'ລິ້ງ YouTube ບໍ່ຖືກຕ້ອງ' });
    const dup = duplicateError(id);
    if (dup) return reply({ error: dup });
    if (Date.now() - lastAdd < 3000) return reply({ error: 'ລໍຖ້າ 3 ວິນາທີ ແລ້ວລອງໃໝ່' });
    if (queue.length >= 50) return reply({ error: 'ຄິວເຕັມແລ້ວ' });
    lastAdd = Date.now();

    // ດຶງຊື່ເພງຈາກ oEmbed (ບໍ່ຕ້ອງໃຊ້ API key)
    let title = 'YouTube: ' + id;
    try {
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' +
        encodeURIComponent('https://www.youtube.com/watch?v=' + id), { signal: AbortSignal.timeout(4000) });
      if (r.ok) title = (await r.json()).title;
    } catch { /* ຖ້າດຶງບໍ່ໄດ້ ໃຊ້ ID ແທນ */ }

    // ກວດອີກຄັ້ງ ເພາະອາດມີຄົນອື່ນເພີ່ມເພງນີ້ ລະຫວ່າງລໍຖ້າຊື່ເພງ
    const dupLater = duplicateError(id);
    if (dupLater) return reply({ error: dupLater });

    queue.push({ qid: nextId++, videoId: id, title }); // ຕ້ອງຢູ່ຫຼັງການກວດ
    if (!current) playNext(); else broadcast();
    reply({ ok: true });
  });

  // ກວດ qid ກ່ອນ ເພື່ອບໍ່ໃຫ້ຂ້າມ 2 ເພງຊ້ອນກັນ
  socket.on('next', qid => {
    if (isHost && current && current.qid === qid) playNext();
  });
});

// ເປີດລິ້ງສາທາລະນະດ້ວຍ Cloudflare Quick Tunnel
function openTunnel() {
  console.log('ກຳລັງສ້າງລິ້ງອອນລາຍ...');
  const t = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${PORT}`]);
  t.on('error', () => console.log('ບໍ່ພົບ cloudflared ກະລຸນາຕິດຕັ້ງກ່ອນ'));
  t.on('exit', code => console.log('tunnel ປິດແລ້ວ, code: ' + code));
  t.stderr.on('data', data => {
    const m = String(data).match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
    if (!m) return;
    guestUrl = m[0];
    console.log('ລິ້ງອອນລາຍ: ' + guestUrl);
    io.emit('url'); // ບອກໜ້າ Host ໃຫ້ໂຫຼດ QR ໃໝ່
  });
}

server.listen(PORT, () => {
  console.log(`ໜ້າ Host:  http://localhost:${PORT}/host.html`);
  console.log(`ໜ້າແຂກ:   ${guestUrl}`);
  if (process.argv.includes('--online')) openTunnel();
});