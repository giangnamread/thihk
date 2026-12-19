/**
 * SERVER KHẢO THÍ TRỰC TUYẾN MÔN HOẠT ĐỘNG TRẢI NGHIỆM, HƯỚNG NGHIỆP
 * Đơn vị: Sở GD-ĐT Quảng Trị - Trung Tâm GDNN-GDTX Gio Linh
 * Giáo viên bộ môn: Nguyễn Giang Nam
 * Cổng hoạt động: http://localhost:3080/
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const PORT = 3080;

const DATA_DIR = path.join(__dirname, 'du_lieu_server');
const SUBMISSIONS_DIR = path.join(DATA_DIR, 'phieu_cham_ss');
const BANK_FILE = path.join(DATA_DIR, 'ngan_hang_cau_hoi.json');
const RECORDS_FILE = path.join(DATA_DIR, 'danh_sach_phieu_cham.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(SUBMISSIONS_DIR)) fs.mkdirSync(SUBMISSIONS_DIR, { recursive: true });
if (!fs.existsSync(BANK_FILE)) fs.writeFileSync(BANK_FILE, JSON.stringify({}, null, 2), 'utf8');
if (!fs.existsSync(RECORDS_FILE)) fs.writeFileSync(RECORDS_FILE, JSON.stringify([], null, 2), 'utf8');

let tunnelProcess = null;
let activeTunnelUrl = '';
let tunnelState = 'stopped';
let tunnelMessage = 'Chưa bật đường hầm Internet.';

function getLanIPs() {
    const nets = os.networkInterfaces();
    const results = [];
    for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
            if (net.family === 'IPv4' && !net.internal) {
                results.push(`http://${net.address}:${PORT}`);
            }
        }
    }
    return results;
}

function startPublicTunnel() {
    if (tunnelProcess && (tunnelState === 'starting' || tunnelState === 'running')) {
        return { state: tunnelState, url: activeTunnelUrl, message: tunnelMessage };
    }

    activeTunnelUrl = '';
    tunnelState = 'starting';
    tunnelMessage = 'Đang khởi tạo đường hầm Internet (Cloudflare Tunnel)...';

    const trySpawn = (cmd, args, fallbackFn) => {
        let proc;
        try {
            proc = spawn(cmd, args, { shell: true, windowsHide: true });
        } catch (e) {
            if (fallbackFn) return fallbackFn();
            tunnelState = 'error';
            tunnelMessage = 'Không tìm thấy công cụ tạo đường hầm trên máy.';
            return;
        }

        tunnelProcess = proc;
        let fallbackTriggered = false;

        const handleOutput = (chunk) => {
            const text = chunk.toString();
            const cfMatch = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
            const ltMatch = text.match(/https:\/\/[a-zA-Z0-9-]+\.loca\.lt/);
            const found = (cfMatch && cfMatch[0]) || (ltMatch && ltMatch[0]);
            if (found && !activeTunnelUrl) {
                activeTunnelUrl = found;
                tunnelState = 'running';
                tunnelMessage = 'Đường hầm Internet đang hoạt động!';
                console.log(`[TUNNEL ONLINE] Link cho hoc sinh: ${activeTunnelUrl}`);
            }
        };

        proc.stdout.on('data', handleOutput);
        proc.stderr.on('data', handleOutput);

        proc.on('error', () => {
            if (!fallbackTriggered && fallbackFn) {
                fallbackTriggered = true;
                fallbackFn();
            } else {
                tunnelState = 'error';
                tunnelMessage = 'Chưa cài cloudflared. Hãy dùng link Wi-Fi nội bộ (LAN) hoặc chạy npx localtunnel --port 3080.';
            }
        });

        proc.on('exit', (code) => {
            if (!activeTunnelUrl && !fallbackTriggered && fallbackFn) {
                fallbackTriggered = true;
                fallbackFn();
                return;
            }
            if (tunnelProcess === proc) {
                tunnelProcess = null;
                if (tunnelState !== 'error') {
                    tunnelState = 'stopped';
                    tunnelMessage = `Đường hầm đã dừng (mã ${code ?? 0}).`;
                }
            }
        });
    };

    trySpawn(
        'cloudflared',
        ['tunnel', '--url', `http://127.0.0.1:${PORT}`],
        () => {
            tunnelMessage = 'Đang thử mở đường hầm dự phòng (localtunnel)...';
            trySpawn('npx', ['--yes', 'localtunnel', '--port', String(PORT)], null);
        }
    );

    return { state: tunnelState, url: activeTunnelUrl, message: tunnelMessage };
}

function sendJSON(res, statusCode, data) {
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end(JSON.stringify(data));
}

function parseRequestBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => {
            body += chunk.toString();
        });
        req.on('end', () => {
            try {
                resolve(body ? JSON.parse(body) : {});
            } catch (err) {
                reject(err);
            }
        });
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = parsedUrl.pathname;

    if (req.method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type'
        });
        return res.end();
    }

    if (pathname === '/api/status' && req.method === 'GET') {
        return sendJSON(res, 200, {
            online: true,
            port: PORT,
            school: 'Sở GD-ĐT Quảng Trị - Trung Tâm GDNN-GDTX Gio Linh',
            teacher: 'Nguyễn Giang Nam',
            lanUrls: getLanIPs(),
            tunnel: {
                state: tunnelState,
                url: activeTunnelUrl,
                message: tunnelMessage
            },
            timestamp: new Date().toISOString()
        });
    }

    if (pathname === '/api/tunnel/start' && req.method === 'POST') {
        const result = startPublicTunnel();
        return sendJSON(res, 200, { success: true, ...result, lanUrls: getLanIPs() });
    }

    if (pathname === '/api/bank' && req.method === 'GET') {
        try {
            const data = JSON.parse(fs.readFileSync(BANK_FILE, 'utf8'));
            return sendJSON(res, 200, { success: true, data });
        } catch (error) {
            return sendJSON(res, 500, { success: false, message: error.message });
        }
    }

    if (pathname === '/api/bank' && req.method === 'POST') {
        try {
            const body = await parseRequestBody(req);
            fs.writeFileSync(BANK_FILE, JSON.stringify(body || {}, null, 2), 'utf8');
            return sendJSON(res, 200, { success: true, message: 'Đã lưu ngân hàng câu hỏi lên Server!' });
        } catch (error) {
            return sendJSON(res, 500, { success: false, message: error.message });
        }
    }

    if (pathname === '/api/records' && req.method === 'GET') {
        try {
            const records = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'));
            return sendJSON(res, 200, { success: true, data: records });
        } catch (error) {
            return sendJSON(res, 500, { success: false, message: error.message });
        }
    }

    if (pathname === '/api/records' && req.method === 'POST') {
        try {
            const payload = await parseRequestBody(req);
            const record = payload.record || payload;
            const records = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'));

            const existingIndex = records.findIndex(r => r.id === record.id);
            if (existingIndex >= 0) {
                records[existingIndex] = record;
            } else {
                records.unshift(record);
            }

            fs.writeFileSync(RECORDS_FILE, JSON.stringify(records, null, 2), 'utf8');

            const safeName = (record.studentName || 'HocSinh')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-zA-Z0-9]/g, '_');
            const fileName = `ss_${record.studentClass || 'Lop'}_${safeName}_${record.examCode || '0000'}.json`;
            fs.writeFileSync(
                path.join(SUBMISSIONS_DIR, fileName),
                JSON.stringify(payload, null, 2),
                'utf8'
            );

            return sendJSON(res, 200, { success: true, fileName, message: 'Đã lưu phiếu chấm cố định vào Server!' });
        } catch (error) {
            return sendJSON(res, 500, { success: false, message: error.message });
        }
    }

    if (pathname.startsWith('/api/records/') && req.method === 'DELETE') {
        try {
            const targetId = decodeURIComponent(pathname.replace('/api/records/', ''));
            const records = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'));
            const filtered = records.filter(r => String(r.id) !== String(targetId));
            fs.writeFileSync(RECORDS_FILE, JSON.stringify(filtered, null, 2), 'utf8');
            return sendJSON(res, 200, { success: true });
        } catch (error) {
            return sendJSON(res, 500, { success: false, message: error.message });
        }
    }

    if (pathname === '/sw.js') {
        const swPath = path.join(__dirname, 'sw.js');
        if (fs.existsSync(swPath)) {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            return fs.createReadStream(swPath).pipe(res);
        }
    }

    if (pathname === '/' || pathname === '/index.html') {
        const indexPath = path.join(__dirname, 'index.html');
        if (fs.existsSync(indexPath)) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            return fs.createReadStream(indexPath).pipe(res);
        } else {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Khong tim thay tep index.html trong thu muc hien tai!');
        }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
});

server.listen(PORT, '0.0.0.0', () => {
    const lanList = getLanIPs();
    console.log('=================================================================');
    console.log(' HE THONG KHAO THI TRUC TUYEN MON HDTN - TT GDNN-GDTX GIO LINH');
    console.log(' Giao vien bo mon : Nguyen Giang Nam');
    console.log(` Server may tinh   : http://localhost:${PORT}/`);
    if (lanList.length > 0) {
        console.log(` Link Wi-Fi (LAN)  : ${lanList.join(' | ')}`);
    }
    console.log(` Thu muc luu phieu : ${SUBMISSIONS_DIR}`);
    console.log('=================================================================');
});