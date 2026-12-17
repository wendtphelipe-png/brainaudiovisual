// Servidor do Estúdio v2 (roda no PC com a placa de vídeo).
// Fila de vídeos com 1 a 3 trabalhos ao mesmo tempo, monitor do PC e acesso
// às pastas e álbuns do Vimeo. Sem dependências: só Node.
//
//   node estudio/server.js        → http://127.0.0.1:3050
//
// Cada vídeo em andamento roda num processo próprio (trabalho.js); a placa
// de vídeo transcreve um por vez, enquanto os outros baixam, traduzem e dublam.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork, spawn } = require('child_process');
const { CONFIG } = require('./motor');
const vimeo = require('./vimeo');

const PORTA = Number(process.env.PORTA || 3050);
const PUBLICO = path.join(__dirname, 'public');
const LOGO = path.join(__dirname, '..', 'design', 'logo');
const ARQ_FILA = path.join(CONFIG.dados, 'fila.json');
const ARQ_HIST = path.join(CONFIG.dados, 'historico.json');
const ENVIOS = path.join(CONFIG.dados, 'envios');
const ARQ_VIMEO_ENV = path.join(CONFIG.dados, 'vimeo-envios.json');
const EXT_MIDIA = /\.(mp4|mov|mkv|avi|webm|m4v|m4a|mp3|wav|aac|flac|ogg)$/i;
fs.mkdirSync(ENVIOS, { recursive: true });

// ---------- estado ----------

let estado = { config: { simultaneos: 1, vozes: 'clonada', saida: CONFIG.saida, pausado: false }, fila: [] };
try {
  const salvo = JSON.parse(fs.readFileSync(ARQ_FILA, 'utf8'));
  estado = { config: { ...estado.config, ...salvo.config }, fila: salvo.fila || [] };
  // O que estava rodando quando o PC desligou volta para a fila
  for (const it of estado.fila) if (it.estado === 'processando') Object.assign(it, { estado: 'aguardando', etapa: 'Retomado após reinício', progresso: 0, arquivos: [] });
} catch { /* primeira vez */ }

// Histórico: todo vídeo que já ficou pronto alguma vez, para não entrar
// na fila de novo sem querer. "Refazer" tira o vídeo do histórico.
// Grava em .tmp e troca pelo arquivo. Se outro programa estiver lendo o
// arquivo (o backup da meia-noite, por exemplo), o Windows recusa a troca:
// tenta de novo por alguns segundos e, se não der, só avisa no registro.
function gravar(arq, texto) {
  fs.writeFileSync(arq + '.tmp', texto, 'utf8');
  for (let i = 0; i < 20; i++) {
    try { return fs.renameSync(arq + '.tmp', arq); }
    catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
  console.error(`Não consegui salvar ${path.basename(arq)} agora (arquivo em uso). Salvo na próxima vez.`);
}

let historico = {};
try { historico = JSON.parse(fs.readFileSync(ARQ_HIST, 'utf8')); } catch { /* vazio */ }
function salvarHistorico() {
  gravar(ARQ_HIST, JSON.stringify(historico, null, 1));
}

// Identidade de um vídeo, igual não importa como o link foi colado
function chaveDe(origem) {
  const v = vimeo.idDoLink(origem);
  if (v) return 'vimeo:' + v.id;
  const y = String(origem).match(/(?:[?&]v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/);
  if (y) return 'youtube:' + y[1];
  if (/^https?:\/\//i.test(origem)) return 'link:' + origem;
  // Arquivo enviado pela tela ganha um prefixo no nome; o histórico usa o nome original
  const nome = path.basename(origem).toLowerCase();
  return 'arquivo:' + (path.dirname(origem) === ENVIOS ? nome.replace(/^[a-z0-9]+-/, '') : nome);
}
for (const it of estado.fila) if (!it.chave) it.chave = chaveDe(it.origem);

let salvarTimer = null;
function salvar() {
  clearTimeout(salvarTimer);
  salvarTimer = setTimeout(() => {
    gravar(ARQ_FILA, JSON.stringify(estado));
  }, 300);
}

const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const processos = new Map(); // id → processo filho

function addLog(it, texto) {
  const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  it.log = [...(it.log || []), `${hora}  ${texto}`].slice(-60);
}

// ---------- placa de vídeo: um vídeo transcreve por vez ----------

let gpuDono = null;
const gpuEspera = [];
function pedirGpu(id) {
  if (!gpuDono) { gpuDono = id; processos.get(id)?.send({ gpu: 'ok' }); }
  else if (!gpuEspera.includes(id)) gpuEspera.push(id);
}
function devolverGpu(id) {
  const i = gpuEspera.indexOf(id);
  if (i >= 0) gpuEspera.splice(i, 1);
  if (gpuDono !== id) return;
  gpuDono = null;
  while (gpuEspera.length) {
    const prox = gpuEspera.shift();
    if (processos.has(prox)) { gpuDono = prox; processos.get(prox).send({ gpu: 'ok' }); break; }
  }
}

// ---------- fila ----------

// Quando o próprio PC falha (desligando, sem memória para abrir programas),
// todos os vídeos que começam morrem na hora. Nesse caso o vídeo volta para a
// fila sem gastar tentativa e a fila espera 2 minutos antes de começar outro.
let esperarAte = 0;
function agendar() {
  if (estado.config.pausado) return;
  if (Date.now() < esperarAte) return;
  const rodando = estado.fila.filter(i => i.estado === 'processando').length;
  let vagas = estado.config.simultaneos - rodando;
  for (const it of estado.fila) {
    if (vagas <= 0) break;
    if (it.estado === 'aguardando') { iniciar(it); vagas--; }
  }
}

function iniciar(it) {
  Object.assign(it, { estado: 'processando', etapa: 'Começando', progresso: 0, erro: null, arquivos: [], inicio: Date.now(), fim: null });
  addLog(it, 'Começou');
  const p = fork(path.join(__dirname, 'trabalho.js'), [], { windowsHide: true, silent: true });
  processos.set(it.id, p);
  p.stderr.on('data', () => {});
  p.stdout.on('data', () => {});
  p.on('message', m => {
    if (m.gpu === 'pedir') pedirGpu(it.id);
    else if (m.gpu === 'devolver') devolverGpu(it.id);
    else if (m.log) addLog(it, m.log);
    else if (m.progresso) { it.etapa = m.progresso.etapa; it.progresso = m.progresso.total; }
    else if (m.titulo) it.titulo = m.titulo;
    else if (m.idioma) Object.assign(it, { idioma: m.idioma.idioma, certeza: m.idioma.certeza, voz: m.idioma.voz || it.voz });
    else if (m.arquivo) it.arquivos = [...new Set([...(it.arquivos || []), m.arquivo])];
    else if (m.fim) {
      Object.assign(it, { estado: 'pronto', etapa: 'Pronto', progresso: 1, destino: m.fim.destino, arquivos: m.fim.arquivos, fim: Date.now(),
        resumo: { idiomas: m.fim.idiomas, tempos: m.fim.tempos, duracao: m.fim.duracao } });
      addLog(it, `Pronto em ${Math.round(m.fim.totalSeg / 60)} min`);
      historico[it.chave] = { titulo: it.titulo, origem: it.origem, destino: m.fim.destino, quando: Date.now(), voz: it.voz || null, idioma: it.idioma || null };
      salvarHistorico();
      if (it.chave.startsWith('vimeo:')) agendarEnvio(it.chave, it);
    } else if (m.erro) {
      Object.assign(it, { estado: 'erro', erro: m.erro, fim: Date.now() });
      addLog(it, 'Erro: ' + m.erro);
      tentarDeNovo(it);
    }
    salvar();
  });
  p.on('exit', code => {
    processos.delete(it.id);
    devolverGpu(it.id);
    if (it.estado === 'processando' && !it.cancelando && Date.now() - it.inicio < 60000) {
      Object.assign(it, { estado: 'aguardando', etapa: 'Na fila (o PC recusou abrir o processo)', progresso: 0, arquivos: [] });
      addLog(it, `O processo não conseguiu nem começar (código ${code}). Voltou para a fila; a fila espera 2 minutos.`);
      esperarAte = Date.now() + 2 * 60 * 1000;
      setTimeout(agendar, 2 * 60 * 1000 + 1000);
    } else if (it.estado === 'processando') {
      Object.assign(it, it.cancelando
        ? { estado: 'cancelado', etapa: 'Cancelado', fim: Date.now() }
        : { estado: 'erro', erro: `O processo parou inesperadamente (código ${code}).`, fim: Date.now() });
      addLog(it, it.estado === 'cancelado' ? 'Cancelado' : it.erro);
      tentarDeNovo(it);
    }
    delete it.cancelando;
    salvar();
    agendar();
  });
  p.send({ job: { id: it.id, origem: it.origem, titulo: it.tituloFixo || undefined, vozes: estado.config.vozes } });
  it.voz = ['ambas', 'clonada'].includes(estado.config.vozes) ? estado.config.vozes : null;
  salvar();
}

// Falhas costumam ser passageiras (internet, Vimeo, memória): o vídeo volta
// para a fila sozinho até 2 vezes antes de ficar em vermelho.
const TENTATIVAS = 2;
function tentarDeNovo(it) {
  if (it.estado !== 'erro' || (it.tentativas || 0) >= TENTATIVAS) return;
  it.tentativas = (it.tentativas || 0) + 1;
  Object.assign(it, { estado: 'aguardando', etapa: `Tentando de novo (${it.tentativas}ª vez)`, progresso: 0, arquivos: [] });
  addLog(it, `Voltou para a fila sozinho (tentativa ${it.tentativas} de ${TENTATIVAS})`);
}

function cancelar(it) {
  const p = processos.get(it.id);
  if (!p) return;
  it.cancelando = true;
  // Encerra o processo e tudo o que ele abriu (yt-dlp, Whisper, ffmpeg)
  spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
}

// Transforma o que foi colado em itens da fila: links soltos, playlists do
// YouTube, pastas e álbuns do Vimeo, arquivos e pastas do PC
async function expandir(texto) {
  const linhas = String(texto || '').split(/\r?\n/).map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
  const itens = [], avisos = [];
  const token = vimeo.lerToken(CONFIG.dados);
  for (const linha of linhas) {
    try {
      if (/^https?:\/\//i.test(linha)) {
        const pasta = vimeo.pastaDoLink(linha);
        if (pasta && token) {
          const vs = await vimeo.videosDe(token, pasta);
          itens.push(...vs.map(v => ({ ...v, fonte: 'vimeo' })));
          if (!vs.length) avisos.push(`Pasta do Vimeo vazia: ${linha}`);
          continue;
        }
        const ref = vimeo.idDoLink(linha);
        if (ref && token) {
          const v = await vimeo.info(token, ref).catch(() => null);
          itens.push({ origem: linha, titulo: v ? v.name : null, duracao: v ? v.duration : null, fonte: 'vimeo' });
          continue;
        }
        if (/[?&]list=|\/playlist|\/showcase\/|\/album\/|\/channels?\/|\/@[^/]+\/?(videos)?$/i.test(linha)) {
          const saida = await rodarTexto(CONFIG.ytdlp, ['--no-warnings', '--flat-playlist', '-J', linha]);
          const j = JSON.parse(saida);
          const entradas = (j.entries || []).filter(e => e && (e.url || e.id));
          for (const e of entradas) {
            const url = e.url && /^https?:/.test(e.url) ? e.url : (/youtu/i.test(linha) ? `https://www.youtube.com/watch?v=${e.id}` : e.url);
            itens.push({ origem: url, titulo: e.title || null, duracao: e.duration || null, fonte: /vimeo/i.test(url) ? 'vimeo' : 'youtube' });
          }
          if (!entradas.length) avisos.push(`Playlist sem vídeos: ${linha}`);
          continue;
        }
        itens.push({ origem: linha, titulo: null, fonte: /vimeo/i.test(linha) ? 'vimeo' : /youtu/i.test(linha) ? 'youtube' : 'link' });
      } else if (fs.existsSync(linha)) {
        const st = fs.statSync(linha);
        const arquivos = st.isDirectory() ? fs.readdirSync(linha).filter(n => EXT_MIDIA.test(n)).sort().map(n => path.join(linha, n)) : [linha];
        if (!arquivos.length) avisos.push(`Nenhum vídeo ou áudio na pasta: ${linha}`);
        itens.push(...arquivos.map(a => ({ origem: a, titulo: path.parse(a).name, fonte: 'arquivo' })));
      } else {
        avisos.push(`Não reconheci: ${linha}`);
      }
    } catch (e) {
      avisos.push(`${linha}: ${String(e.message || e).split('\n').filter(Boolean).pop()}`);
    }
  }
  return { itens, avisos };
}

function adicionar(itens, forcar = false) {
  const ativos = new Set(estado.fila.filter(i => ['aguardando', 'processando'].includes(i.estado)).map(i => i.chave));
  let n = 0, repetidos = 0;
  const jaProcessados = [];
  for (const v of itens) {
    const chave = chaveDe(v.origem);
    if (ativos.has(chave)) { repetidos++; continue; }
    if (historico[chave] && !forcar) { jaProcessados.push({ origem: v.origem, titulo: v.titulo || historico[chave].titulo, duracao: v.duracao }); continue; }
    if (historico[chave]) { delete historico[chave]; salvarHistorico(); }
    ativos.add(chave);
    estado.fila.push({ id: novoId(), chave, origem: v.origem, titulo: v.titulo, tituloFixo: v.titulo || null, fonte: v.fonte, duracaoVideo: v.duracao || null,
      estado: 'aguardando', etapa: 'Na fila', progresso: 0, arquivos: [], criado: Date.now(), log: [] });
    n++;
  }
  salvar();
  agendar();
  return { adicionados: n, repetidos, jaProcessados };
}

function rodarTexto(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', c => (c === 0 ? resolve(out) : reject(new Error(err.trim() || `código ${c}`))));
  });
}

// ---------- monitor do PC ----------

const sistema = { cpu: 0, ram: {}, gpu: null, discos: [] };
let cpuAntes = os.cpus();
function medirSistema() {
  const agora = os.cpus();
  let ocupado = 0, total = 0;
  agora.forEach((c, i) => {
    const a = cpuAntes[i].times, b = c.times;
    const t = (b.user + b.nice + b.sys + b.irq + b.idle) - (a.user + a.nice + a.sys + a.irq + a.idle);
    ocupado += t - (b.idle - a.idle); total += t;
  });
  cpuAntes = agora;
  sistema.cpu = total ? Math.round((ocupado / total) * 100) : 0;
  sistema.ram = { usado: os.totalmem() - os.freemem(), total: os.totalmem() };
  sistema.discos = ['C:\\', 'D:\\', 'G:\\'].map(d => {
    try { const s = fs.statfsSync(d); return { nome: d.slice(0, 2), livre: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
  }).filter(Boolean);
  rodarTexto('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'])
    .then(o => {
      const [nome, uso, memUsada, memTotal, temp] = o.trim().split('\n')[0].split(',').map(s => s.trim());
      sistema.gpu = { nome, uso: +uso, memUsada: +memUsada, memTotal: +memTotal, temp: +temp };
    })
    .catch(() => { sistema.gpu = null; });
}
medirSistema();
setInterval(medirSistema, 2000);

// ---------- Vimeo ----------

let cacheVimeo = { quando: 0, dados: null };
async function estadoVimeo(forcar = false) {
  const token = vimeo.lerToken(CONFIG.dados);
  if (!token) return { conectado: false };
  if (!forcar && cacheVimeo.dados && Date.now() - cacheVimeo.quando < 5 * 60000) return cacheVimeo.dados;
  try {
    const [conta, pastas] = await Promise.all([vimeo.conta(token), vimeo.listarPastas(token)]);
    cacheVimeo = { quando: Date.now(), dados: { conectado: true, conta: conta.nome, pastas } };
  } catch (e) {
    cacheVimeo = { quando: Date.now(), dados: { conectado: false, erro: e.message } };
  }
  return cacheVimeo.dados;
}

// Vídeos de uma pasta, guardados por 2 minutos (abrir e fechar pastas na tela)
const cachePastas = new Map();
async function videosVimeo(token, ref) {
  const k = ref.tipo + ':' + ref.id;
  const c = cachePastas.get(k);
  if (c && Date.now() - c.quando < 120000) return c.lista;
  const lista = await vimeo.videosDe(token, ref);
  cachePastas.set(k, { quando: Date.now(), lista });
  return lista;
}

// ---------- envio ao Vimeo e conferência ----------

// O que já foi enviado ao vídeo original no Vimeo, por vídeo:
// { chave: { legendas: { EN: { id, falas, ok, quando } }, erro, quando } }
let enviosVimeo = {};
try { enviosVimeo = JSON.parse(fs.readFileSync(ARQ_VIMEO_ENV, 'utf8')); } catch { /* vazio */ }
function salvarEnvios() {
  gravar(ARQ_VIMEO_ENV, JSON.stringify(enviosVimeo, null, 1));
}

const SIGLAS = ['PT', 'EN', 'ES'];
const NOME_LEGENDA = { PT: 'Português', EN: 'English', ES: 'Español' };
const filaEnvio = [];
let enviando = null;

function agendarEnvio(chave, it) {
  if (!filaEnvio.includes(chave) && enviando !== chave) filaEnvio.push(chave);
  if (it) addLog(it, 'Legendas: na fila de envio ao Vimeo');
  proximoEnvio();
}

// Um vídeo por vez, para não esbarrar no limite de chamadas do Vimeo
async function proximoEnvio() {
  if (enviando || !filaEnvio.length) return;
  enviando = filaEnvio.shift();
  const chave = enviando;
  const h = historico[chave];
  const it = estado.fila.find(i => i.chave === chave);
  const reg = enviosVimeo[chave] = { ...(enviosVimeo[chave] || {}), legendas: { ...((enviosVimeo[chave] || {}).legendas || {}) }, erro: null };
  try {
    const token = vimeo.lerToken(CONFIG.dados);
    if (!token) throw new Error('Vimeo não conectado.');
    if (!h || !h.destino) throw new Error('Vídeo sem pasta de saída.');
    const id = chave.slice('vimeo:'.length);
    for (const s of SIGLAS) {
      const arquivo = path.join(h.destino, `${s}.vtt`);
      if (!fs.existsSync(arquivo)) continue;
      const r = await vimeo.enviarLegenda(token, id, { idioma: s.toLowerCase(), nome: NOME_LEGENDA[s], arquivo, idAntigo: reg.legendas[s] && reg.legendas[s].id });
      reg.legendas[s] = { ...r, quando: Date.now() };
      salvarEnvios();
      if (it) addLog(it, r.ok ? `Legenda ${s} enviada ao Vimeo e conferida (${r.falas} falas)` : `Legenda ${s} enviada, mas a conferência não bateu (${r.falasVimeo} de ${r.falas} falas)`);
    }
    // A legenda automática (IA) do Vimeo sai do ar quando a do estúdio entra
    if (Object.values(reg.legendas).some(l => l.ok)) {
      const n = await vimeo.desligarAutomaticas(token, id);
      reg.automaticaAtiva = false;
      if (it && n) addLog(it, `Legenda automática (IA) do Vimeo desligada`);
    }
    reg.quando = Date.now();
  } catch (e) {
    reg.erro = e.message;
    if (it) addLog(it, 'Envio ao Vimeo falhou: ' + e.message);
  }
  salvarEnvios();
  salvar();
  enviando = null;
  proximoEnvio();
}

// Confere no próprio Vimeo se as legendas que o estúdio enviou continuam lá
async function verificarNoVimeo(chave) {
  const token = vimeo.lerToken(CONFIG.dados);
  const reg = enviosVimeo[chave];
  if (!token || !reg || !reg.legendas) return;
  const faixas = await vimeo.legendas(token, chave.slice('vimeo:'.length));
  reg.automaticaAtiva = faixas.some(t => t.ativa && /-x-autogen$/i.test(t.idioma || ''));
  for (const [s, l] of Object.entries(reg.legendas)) {
    const f = faixas.find(t => t.id === l.id);
    Object.assign(l, { ok: !!f && f.ativa && f.falas === l.falas, falasVimeo: f ? f.falas : null, conferido: Date.now() });
  }
  salvarEnvios();
}

// ---------- áudios dublados no Vimeo ----------
// O token do estúdio só lê as faixas de áudio; criar, finalizar e apagar exigem
// o login do site. Quem faz essas três coisas é a extensão do Chrome
// (estudio/extensao-vimeo): a cada minuto ela pede /api/audios/tarefas, faz
// cada uma no Vimeo e devolve em /api/audios/resultado. O arquivo em si o
// estúdio sobe direto do PC para o Google Cloud.
// Por idioma: (sem registro) → criada → enviada → processando → pronta.
// Ao ficar pronta, faixas antigas do mesmo idioma no vídeo são apagadas
// (autorizado pelo Phelipe em 28/10/2026).
const extensao = { contato: 0, aviso: null };
const subindoAudio = new Set();
const ESPERA_ERRO = 10 * 60 * 1000;

// Faixas que o Claude subiu à mão em 28/10/2026, antes desta automação
const AUDIOS_JA_ENVIADOS = {
  'vimeo:1181299405': { PT: '2749f71d-e8df-4bb0-9e36-d6a6826ed661', ES: '8c4ceaa2-f54a-4376-be1d-c92e216124a6' },
  'vimeo:1232765205': { PT: 'fd6b30e7-3f40-43f4-b91d-dfa41c57f647', EN: 'ea7a9a76-45fb-453a-b96e-3efd11b6de37' },
  'vimeo:1131927494': { EN: '3524c958-0bdd-4784-bb37-19d0f9fcdbd9', ES: 'dce71fbf-ae5d-419e-b550-7cd6952b80b9' },
  'vimeo:1131484389': { EN: '53c8a555-4c6d-4868-8d82-5c19eddcbac4', PT: '5e0d98a9-48e2-4ef1-9cfd-117c974aa523' },
  'vimeo:1232765039': { EN: 'e5c07610-b421-4150-a751-505e29e74f05', ES: 'afc16d6f-081d-4b27-843d-9def56d875e6' },
  'vimeo:1181299404': { PT: '612e2e41-c131-41e1-b64d-ea8789316dd1', ES: '689e35a8-e7af-4f03-986a-a632366cc7ef' },
};
for (const [chave, faixas] of Object.entries(AUDIOS_JA_ENVIADOS)) {
  const reg = enviosVimeo[chave] = enviosVimeo[chave] || {};
  reg.audios = reg.audios || {};
  for (const [s, id] of Object.entries(faixas)) if (!reg.audios[s]) reg.audios[s] = { estado: 'pronta', faixa: id, antigas: [], quando: Date.now() };
}
// Envio do arquivo interrompido quando o estúdio desligou: cria a faixa de novo
for (const reg of Object.values(enviosVimeo))
  for (const a of Object.values(reg.audios || {}))
    if (a.estado === 'criada') Object.assign(a, { estado: 'erro', erro: 'O estúdio foi desligado durante o envio.', quando: 0 });

// Idiomas dublados de uma aula: os que não são o original e têm o MP3 pronto
function dublagensDe(chave) {
  const h = historico[chave];
  if (!h || !h.destino || !h.idioma || !chave.startsWith('vimeo:')) return [];
  return SIGLAS.filter(s => s.toLowerCase() !== h.idioma && fs.existsSync(path.join(h.destino, `${s}.mp3`)));
}

function audioDe(chave, s) {
  const reg = enviosVimeo[chave] = enviosVimeo[chave] || {};
  reg.audios = reg.audios || {};
  return reg.audios[s];
}

// Pergunta ao Vimeo (pelo token) se as faixas finalizadas já foram processadas
async function conferirAudios(token) {
  for (const [chave, reg] of Object.entries(enviosVimeo)) {
    const esperando = Object.entries(reg.audios || {}).filter(([, a]) => a.estado === 'processando');
    if (!esperando.length) continue;
    const { faixas } = await vimeo.audios(token, chave.slice('vimeo:'.length));
    const it = estado.fila.find(i => i.chave === chave);
    for (const [s, a] of esperando) {
      const f = faixas.find(x => x.uri.endsWith('/' + a.faixa));
      if (!f) Object.assign(a, { estado: 'erro', erro: 'A faixa sumiu do Vimeo.', quando: Date.now() });
      else if (f.processado === 'complete') {
        // As antigas do mesmo idioma só saem depois que a nova está pronta
        a.antigas = faixas.filter(x => x.idioma === s.toLowerCase() && !x.uri.endsWith('/' + a.faixa)).map(x => x.uri);
        Object.assign(a, { estado: 'pronta', quando: Date.now() });
        if (it) addLog(it, `Áudio ${s} pronto no Vimeo`);
      } else if (f.processado === 'error' || f.enviado === 'error') Object.assign(a, { estado: 'erro', erro: 'O Vimeo não conseguiu processar o áudio.', quando: Date.now() });
      else if (Date.now() - a.quando > 30 * 60 * 1000) Object.assign(a, { estado: 'erro', erro: 'O Vimeo não terminou de processar em 30 minutos.', quando: Date.now() });
    }
  }
  salvarEnvios();
}

// Lista o que a extensão precisa fazer agora no Vimeo
async function tarefasAudio() {
  const token = vimeo.lerToken(CONFIG.dados);
  if (token) await conferirAudios(token).catch(e => { extensao.aviso = 'Conferência dos áudios falhou: ' + e.message; });
  const tarefas = [];
  let novas = 0;
  for (const chave of Object.keys(historico)) {
    if (!dentroDe(historico[chave].destino, estado.config.saida)) continue;
    const video = chave.slice('vimeo:'.length);
    for (const s of dublagensDe(chave)) {
      const a = audioDe(chave, s);
      const tentar = !a || (a.estado === 'erro' && (a.tentativas || 0) < 3 && Date.now() - a.quando > ESPERA_ERRO);
      // Duas faixas novas por rodada: o arquivo sobe pelo PC, uma por vez
      if (tentar && novas < 2) {
        novas++;
        tarefas.push({ id: `${chave}|${s}|criar`, tipo: 'criar', video, idioma: s.toLowerCase(), nome: NOME_LEGENDA[s],
          tamanho: fs.statSync(path.join(historico[chave].destino, `${s}.mp3`)).size });
      } else if (a && a.estado === 'enviada') tarefas.push({ id: `${chave}|${s}|completar`, tipo: 'completar', video, uid: a.uid });
      else if (a && a.estado === 'pronta') for (const uri of a.antigas || []) tarefas.push({ id: `${chave}|${s}|apagar|${uri}`, tipo: 'apagar', uri });
    }
  }
  return tarefas;
}

async function subirAudio(chave, s, a, link) {
  const it = estado.fila.find(i => i.chave === chave);
  subindoAudio.add(chave + s);
  try {
    const tam = await vimeo.enviarGcs(link, path.join(historico[chave].destino, `${s}.mp3`));
    Object.assign(a, { estado: 'enviada', quando: Date.now() });
    if (it) addLog(it, `Áudio ${s} enviado ao Vimeo (${(tam / 1048576).toFixed(0)} MB)`);
  } catch (e) {
    Object.assign(a, { estado: 'erro', erro: e.message, quando: Date.now() });
    if (it) addLog(it, `Envio do áudio ${s} falhou: ${e.message}`);
  }
  subindoAudio.delete(chave + s);
  salvarEnvios();
}

// O que a extensão fez no Vimeo
function resultadoAudio({ id, ok, erro, faixa, uid, link }) {
  const [chave, s, tipo, uri] = String(id).split('|');
  const a = audioDe(chave, s);
  if (!ok) {
    if (tipo === 'apagar') { if (a) a.erroApagar = erro; }
    else enviosVimeo[chave].audios[s] = { ...(a || {}), estado: 'erro', erro: erro || 'falhou', quando: Date.now(), tentativas: ((a && a.tentativas) || 0) + 1 };
  } else if (tipo === 'criar') {
    // Só sobe o arquivo para o Google Cloud do Vimeo, nunca para outro endereço
    if (!/^https:\/\/storage\.googleapis\.com\//.test(link || '')) return;
    const novo = enviosVimeo[chave].audios[s] = { estado: 'criada', faixa, uid, quando: Date.now(), tentativas: (a && a.tentativas) || 0 };
    subirAudio(chave, s, novo, link);
  } else if (tipo === 'completar' && a) Object.assign(a, { estado: 'processando', quando: Date.now() });
  else if (tipo === 'apagar' && a) {
    a.antigas = (a.antigas || []).filter(x => x !== uri);
    const it = estado.fila.find(i => i.chave === chave);
    if (it) addLog(it, `Áudio ${s} antigo apagado do Vimeo`);
  }
  salvarEnvios();
}

const dentroDe = (pasta, base) => path.resolve(pasta || '').toLowerCase().startsWith(path.resolve(base).toLowerCase() + path.sep);

// Uma linha por aula da pasta de saída atual: o que foi gerado e o que já está no Vimeo
function conferencia() {
  const linhas = new Map();
  for (const [chave, h] of Object.entries(historico)) {
    if (!dentroDe(h.destino, estado.config.saida)) continue;
    const arquivos = {};
    for (const s of SIGLAS) arquivos[s] = { audio: fs.existsSync(path.join(h.destino, `${s}.mp3`)), legenda: fs.existsSync(path.join(h.destino, `${s}.vtt`)) };
    linhas.set(chave, { chave, titulo: h.titulo, origem: h.origem, estado: 'pronto', quando: h.quando, voz: h.voz, idioma: h.idioma, arquivos });
  }
  for (const it of estado.fila) {
    if (linhas.has(it.chave) || !['aguardando', 'processando', 'erro'].includes(it.estado)) continue;
    linhas.set(it.chave, { chave: it.chave, titulo: it.titulo || it.origem, origem: it.origem, estado: it.estado, progresso: it.progresso, etapa: it.etapa, erro: it.erro });
  }
  return [...linhas.values()].map(l => {
    const e = enviosVimeo[l.chave];
    const audios = {};
    for (const s of dublagensDe(l.chave)) {
      const a = e && e.audios && e.audios[s];
      audios[s] = a ? { estado: subindoAudio.has(l.chave + s) ? 'subindo' : a.estado, erro: a.erro, antigas: (a.antigas || []).length } : { estado: 'pendente' };
    }
    return { ...l, vimeo: l.chave.startsWith('vimeo:'), audios, envio: e ? { legendas: e.legendas, erro: e.erro, quando: e.quando, automaticaAtiva: !!e.automaticaAtiva } : null,
      enviando: enviando === l.chave || filaEnvio.includes(l.chave) };
  }).sort((a, b) => String(a.titulo).localeCompare(String(b.titulo), 'pt', { numeric: true }));
}

// ---------- HTTP ----------

const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

function enviarArquivo(res, arq) {
  fs.readFile(arq, (err, dados) => {
    if (err) { res.writeHead(404); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(dados);
  });
}
function json(res, obj, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Private-Network': 'true' });
  res.end(JSON.stringify(obj));
}
function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function itemPublico(it) {
  const { tituloFixo, cancelando, ...resto } = it;
  return resto;
}

// Seletor de pastas dentro da própria tela. (A janela do Windows abria
// atrás do navegador, porque o Windows não deixa um programa em segundo plano
// passar para a frente.) Sem caminho, lista os discos e atalhos.
const OCULTAS = /^(\$|System Volume Information$|Config\.Msi$|Recovery$|PerfLogs$|\.)/i;
function listarPastasPc(caminho) {
  if (!caminho) {
    const discos = [];
    for (const letra of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      try { fs.statfsSync(letra + ':\\'); discos.push({ nome: `Disco ${letra}:`, caminho: letra + ':\\' }); } catch { /* não existe */ }
    }
    const atalhos = ['G:\\Meu Drive', 'G:\\Drives compartilhados'].filter(p => fs.existsSync(p))
      .map(p => ({ nome: p.endsWith('Meu Drive') ? 'Google Drive (Meu Drive)' : 'Google Drive (compartilhados)', caminho: p }));
    return { caminho: '', pai: null, pastas: [...atalhos, ...discos] };
  }
  const atual = path.resolve(caminho);
  const pastas = fs.readdirSync(atual, { withFileTypes: true })
    .filter(d => d.isDirectory() && !OCULTAS.test(d.name))
    .map(d => ({ nome: d.name, caminho: path.join(atual, d.name) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt', { numeric: true }));
  const pai = path.dirname(atual);
  return { caminho: atual, pai: pai === atual ? '' : pai, pastas };
}

function abrirNoExplorer(pasta) {
  fs.mkdirSync(pasta, { recursive: true });
  spawn('explorer.exe', [path.resolve(pasta)], { detached: true, stdio: 'ignore' }).unref();
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Private-Network': 'true' }); return res.end(); }
    // O Hub do site confere este endereço para saber se o estúdio está ligado
    if (p === '/api/status') return json(res, { status: 'online', versao: 'v2' });
    if (p === '/api/estado') {
      return json(res, { config: estado.config, fila: estado.fila.map(itemPublico), sistema, gpuDono, processados: Object.keys(historico),
        vimeo: { conectado: !!vimeo.lerToken(CONFIG.dados), conta: cacheVimeo.dados && cacheVimeo.dados.conta } });
    }
    if (p === '/api/vimeo') return json(res, await estadoVimeo(url.searchParams.get('atualizar') === '1'));
    const mp = p.match(/^\/api\/vimeo\/(pasta|album)\/(\d+)$/);
    if (mp) {
      const token = vimeo.lerToken(CONFIG.dados);
      if (!token) return json(res, { erro: 'Vimeo não conectado.' }, 400);
      const vs = await videosVimeo(token, { tipo: mp[1], id: mp[2] });
      return json(res, vs.map(v => ({ ...v, chave: chaveDe(v.origem) })));
    }
    if (p === '/api/historico') return json(res, historico);
    if (p === '/api/conferencia') return json(res, { saida: estado.config.saida, linhas: conferencia(), extensao });
    if (p === '/api/audios/tarefas') {
      extensao.contato = Date.now();
      const aviso = url.searchParams.get('aviso');
      extensao.aviso = aviso || null;
      return json(res, aviso ? [] : await tarefasAudio());
    }
    if (req.method === 'POST' && p === '/api/audios/resultado') {
      const { resultados = [] } = await lerCorpo(req);
      for (const r of resultados) resultadoAudio(r);
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/conferencia/enviar') {
      // Sem lista: envia tudo o que está pronto e ainda não foi enviado (ou falhou)
      const { chaves } = await lerCorpo(req);
      const alvo = Array.isArray(chaves) ? chaves : conferencia().filter(l => l.vimeo && l.estado === 'pronto' && (!l.envio || l.envio.erro || Object.values(l.envio.legendas || {}).some(x => !x.ok) || !Object.keys(l.envio.legendas || {}).length)).map(l => l.chave);
      for (const c of alvo) if (historico[c]) agendarEnvio(c, estado.fila.find(i => i.chave === c));
      return json(res, { agendados: alvo.length });
    }
    if (req.method === 'POST' && p === '/api/conferencia/verificar') {
      const lista = conferencia().filter(l => enviosVimeo[l.chave]);
      for (const l of lista) { try { await verificarNoVimeo(l.chave); } catch (e) { enviosVimeo[l.chave].erro = e.message; } }
      salvarEnvios();
      return json(res, { conferidos: lista.length });
    }
    if (req.method === 'POST' && p === '/api/historico/limpar') {
      const { chaves = [] } = await lerCorpo(req);
      for (const c of chaves) delete historico[c];
      salvarHistorico();
      return json(res, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/adicionar') {
      const corpo = await lerCorpo(req);
      let r;
      if (corpo.vimeo) {
        const token = vimeo.lerToken(CONFIG.dados);
        if (!token) return json(res, { erro: 'Vimeo não conectado.' }, 400);
        const vs = await videosVimeo(token, corpo.vimeo);
        r = { itens: vs.map(v => ({ ...v, fonte: 'vimeo' })), avisos: vs.length ? [] : ['A pasta escolhida não tem vídeos.'] };
      } else if (Array.isArray(corpo.videos)) {
        r = { itens: corpo.videos.map(v => ({ ...v, fonte: v.fonte || (/vimeo/i.test(v.origem) ? 'vimeo' : 'link') })), avisos: [] };
      } else {
        r = await expandir(corpo.texto);
      }
      return json(res, { ...adicionar(r.itens, !!corpo.forcar), avisos: r.avisos });
    }
    if (req.method === 'POST' && p === '/api/enviar') {
      // Arquivo do PC enviado pela tela (corpo = o próprio arquivo)
      const nome = path.basename(decodeURIComponent(req.headers['x-nome'] || 'video.mp4')).replace(/[<>:"/\\|?*]/g, '_');
      const destino = path.join(ENVIOS, `${Date.now().toString(36)}-${nome}`);
      const out = fs.createWriteStream(destino);
      req.pipe(out);
      out.on('finish', () => json(res, adicionar([{ origem: destino, titulo: path.parse(nome).name, fonte: 'arquivo' }])));
      out.on('error', e => json(res, { erro: e.message }, 500));
      return;
    }
    if (req.method === 'POST' && p === '/api/config') {
      const c = await lerCorpo(req);
      if (c.simultaneos != null) estado.config.simultaneos = Math.min(3, Math.max(1, Number(c.simultaneos) || 1));
      if (c.vozes) estado.config.vozes = ['ambas', 'auto'].includes(c.vozes) ? c.vozes : 'clonada';
      if (c.pausado != null) estado.config.pausado = !!c.pausado;
      if (c.saida) {
        fs.mkdirSync(c.saida, { recursive: true });
        estado.config.saida = c.saida;
      }
      CONFIG.saida = estado.config.saida;
      process.env.ESTUDIO_SAIDA = estado.config.saida;
      salvar();
      agendar();
      return json(res, estado.config);
    }
    if (p === '/api/pastas') {
      try { return json(res, listarPastasPc(url.searchParams.get('caminho') || '')); }
      catch (e) { return json(res, { erro: 'Não foi possível abrir essa pasta.' }, 400); }
    }
    if (req.method === 'POST' && p === '/api/pastas/criar') {
      const { caminho, nome } = await lerCorpo(req);
      const limpo = String(nome || '').replace(/[<>:"/\\|?*]/g, ' ').trim();
      if (!caminho || !limpo) return json(res, { erro: 'Dê um nome para a pasta.' }, 400);
      const nova = path.join(caminho, limpo);
      fs.mkdirSync(nova, { recursive: true });
      return json(res, { caminho: nova });
    }
    if (req.method === 'POST' && p === '/api/abrir-saida') {
      abrirNoExplorer(estado.config.saida);
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/limpar') {
      estado.fila = estado.fila.filter(i => !['pronto', 'cancelado'].includes(i.estado));
      salvar();
      return json(res, { ok: true });
    }
    const m = p.match(/^\/api\/item\/([\w-]+)\/(tentar|remover|cancelar|abrir|subir)$/);
    if (req.method === 'POST' && m) {
      const it = estado.fila.find(i => i.id === m[1]);
      if (!it) return json(res, { erro: 'Item não encontrado' }, 404);
      const acao = m[2];
      if (acao === 'tentar' && ['erro', 'cancelado', 'pronto'].includes(it.estado)) {
        // Refazer um vídeo pronto: ele sai do histórico
        if (historico[it.chave]) { delete historico[it.chave]; salvarHistorico(); }
        Object.assign(it, { estado: 'aguardando', etapa: 'Na fila', progresso: 0, erro: null, arquivos: [], tentativas: 0 });
        addLog(it, 'Voltou para a fila');
      } else if (acao === 'remover' && it.estado !== 'processando') {
        estado.fila = estado.fila.filter(i => i !== it);
      } else if (acao === 'cancelar') {
        if (it.estado === 'processando') cancelar(it);
        else if (it.estado === 'aguardando') Object.assign(it, { estado: 'cancelado', etapa: 'Cancelado' });
      } else if (acao === 'abrir' && it.destino) {
        abrirNoExplorer(it.destino);
      } else if (acao === 'subir' && it.estado === 'aguardando') {
        // Passa para o começo da fila de espera
        estado.fila = estado.fila.filter(i => i !== it);
        const primeiro = estado.fila.findIndex(i => i.estado === 'aguardando');
        estado.fila.splice(primeiro < 0 ? estado.fila.length : primeiro, 0, it);
      }
      salvar();
      agendar();
      return json(res, { ok: true });
    }

    if (p === '/' || p === '/index.html') return enviarArquivo(res, path.join(PUBLICO, 'index.html'));
    if (p.startsWith('/logo/')) return enviarArquivo(res, path.join(LOGO, path.basename(p)));
    if (/^\/[\w.-]+\.(css|js|svg|png|ico)$/.test(p)) return enviarArquivo(res, path.join(PUBLICO, path.basename(p)));
    res.writeHead(404); res.end('Não encontrado');
  } catch (e) {
    json(res, { erro: e.message }, 500);
  }
});

CONFIG.saida = estado.config.saida;
process.env.ESTUDIO_SAIDA = estado.config.saida;
// Já ligado (alguém clicou duas vezes): este segundo servidor só sai
servidor.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log(`O estúdio já está ligado em http://127.0.0.1:${PORTA}`); process.exit(0); }
  throw e;
});
// Um erro inesperado em qualquer parte não pode derrubar a fila inteira:
// fica anotado no registro e o estúdio segue. Se mesmo assim ele cair ou
// travar, o guardiao.js liga de novo.
process.on('uncaughtException', e => console.error(new Date().toLocaleString('pt-BR'), 'Erro inesperado:', e.stack || e));
process.on('unhandledRejection', e => console.error(new Date().toLocaleString('pt-BR'), 'Erro inesperado:', (e && e.stack) || e));
servidor.listen(PORTA, '127.0.0.1', () => {
  console.log(`Estúdio v2 em http://127.0.0.1:${PORTA}`);
  estadoVimeo().catch(() => {});
  agendar();
});
