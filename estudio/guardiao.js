// Guardião do estúdio: mantém o server.js sempre ligado.
// - Se o estúdio não estiver respondendo, liga.
// - Se ele cair, liga de novo em 10 segundos.
// - Se ele travar (3 minutos sem responder), encerra e liga de novo.
// Roda um só por vez (segura a porta 3049). O ligar-estudio.vbs abre este
// arquivo, e a tarefa agendada "Guardião do estúdio" o chama a cada 5 minutos
// caso o próprio guardião tenha sido fechado.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const PORTA = 3050;
const REGISTRO_SERVIDOR = path.join(__dirname, 'dados', 'servidor.log');
const REGISTRO = path.join(__dirname, 'guardiao.log');
const INTERVALO = 30 * 1000;
const FALHAS_PARA_TRAVADO = 6; // 6 x 30 s = 3 minutos sem responder

function anotar(texto) {
  const linha = `${new Date().toLocaleString('pt-BR')}  ${texto}\n`;
  try { fs.appendFileSync(REGISTRO, linha); } catch { /* segue */ }
}

function respondendo() {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port: PORTA, path: '/api/status', timeout: 10000 }, res => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

// PID de quem está ocupando a porta do estúdio (servidor travado)
function donoDaPorta() {
  return new Promise(resolve => {
    execFile('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true }, (e, saida) => {
      const l = String(saida || '').split(/\r?\n/).find(x => x.includes(`127.0.0.1:${PORTA} `) && /LISTENING|ESCUTANDO/.test(x));
      resolve(l ? Number(l.trim().split(/\s+/).pop()) : null);
    });
  });
}

let servidor = null;
let falhas = 0;

function ligar() {
  if (servidor) return;
  const log = fs.openSync(REGISTRO_SERVIDOR, 'a');
  servidor = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    cwd: path.dirname(__dirname), windowsHide: true, stdio: ['ignore', log, log],
  });
  fs.closeSync(log);
  anotar(`Estúdio ligado (PID ${servidor.pid}).`);
  servidor.on('exit', code => {
    anotar(`Estúdio parou (código ${code}). Ligando de novo em 10 segundos.`);
    servidor = null;
    setTimeout(verificar, 10000);
  });
}

async function verificar() {
  if (await respondendo()) { falhas = 0; return; }
  const pid = await donoDaPorta();
  if (!pid) { falhas = 0; return ligar(); }
  // Tem alguém na porta, mas não responde: dá um tempo antes de encerrar
  falhas++;
  if (falhas < FALHAS_PARA_TRAVADO) return;
  anotar(`Estúdio travado há ${falhas * INTERVALO / 60000} minutos. Encerrando o PID ${pid}.`);
  falhas = 0;
  execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => setTimeout(verificar, 5000));
}

const trava = net.createServer();
trava.on('error', () => process.exit(0)); // já existe um guardião
trava.listen(3049, '127.0.0.1', () => {
  anotar('Guardião ligado.');
  verificar();
  setInterval(verificar, INTERVALO);
});
