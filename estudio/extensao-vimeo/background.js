// A cada minuto pergunta ao estúdio o que fazer no Vimeo e faz com o login
// deste Chrome. O Vimeo só aceita criar, finalizar e apagar faixas de áudio
// com o login do site; o token do estúdio só lê. O login nunca sai daqui: o
// estúdio só recebe o link de envio do Google Cloud de cada faixa.
const ESTUDIO = 'http://127.0.0.1:3050';
const API = 'https://vimeo.com/api/v3';
let rodando = false;

chrome.alarms.create('rodada', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(rodada);
chrome.runtime.onStartup.addListener(rodada);
chrome.runtime.onInstalled.addListener(rodada);

async function avisar(texto) {
  await fetch(`${ESTUDIO}/api/audios/tarefas?aviso=${encodeURIComponent(texto)}`).catch(() => {});
}

async function fazer(t, H) {
  if (t.tipo === 'criar') {
    const v = await (await fetch(`${API}/videos/${t.video}?fields=metadata.connections.versions.current_uri`, { headers: H })).json();
    const versao = v.metadata && v.metadata.connections.versions.current_uri;
    if (!versao) throw new Error('Vídeo não encontrado no Vimeo.');
    const r = await fetch(`${API}${versao}/audiotracks`, { method: 'POST', headers: H,
      body: JSON.stringify({ language_code: t.idioma, type: 'main', name: t.nome, upload: { size: t.tamanho, approach: 'gcs', mime_type: 'audio/mpeg' } }) });
    const j = await r.json();
    if (!r.ok) throw new Error(`Vimeo recusou criar a faixa (HTTP ${r.status}): ${j.developer_message || j.error || ''}`);
    return { faixa: j.uri.split('/').pop(), uid: j.upload.gcs_uid, link: j.upload.gcs[0].upload_link };
  }
  if (t.tipo === 'completar') {
    const r = await fetch(`${API}/videos/${t.video}/upload_attempts/${t.uid}/complete`, { method: 'POST', headers: H, body: JSON.stringify({ title: '' }) });
    if (!r.ok) throw new Error(`Vimeo recusou finalizar (HTTP ${r.status}).`);
    return {};
  }
  if (t.tipo === 'apagar') {
    const r = await fetch(API + t.uri, { method: 'DELETE', headers: H });
    if (!r.ok && r.status !== 404) throw new Error(`Vimeo recusou apagar (HTTP ${r.status}).`);
    return {};
  }
  throw new Error('Tarefa desconhecida: ' + t.tipo);
}

async function rodada() {
  if (rodando) return;
  rodando = true;
  try {
    let tarefas;
    try {
      const r = await fetch(`${ESTUDIO}/api/audios/tarefas`);
      if (!r.ok) return;
      tarefas = await r.json();
    } catch { return; } // estúdio desligado
    if (!Array.isArray(tarefas) || !tarefas.length) return;

    let jwt;
    try {
      const vw = await (await fetch('https://vimeo.com/_next/viewer', { credentials: 'include' })).json();
      if (vw.user && vw.jwt) jwt = vw.jwt;
    } catch { /* abaixo */ }
    if (!jwt) return avisar('faça login no Vimeo no Chrome que tem a extensão');

    const H = { Authorization: 'jwt ' + jwt, Accept: 'application/vnd.vimeo.*+json;version=3.4.9', 'Content-Type': 'application/json' };
    const resultados = [];
    for (const t of tarefas) {
      try { resultados.push({ id: t.id, ok: true, ...(await fazer(t, H)) }); }
      catch (e) { resultados.push({ id: t.id, ok: false, erro: e.message }); }
    }
    await fetch(`${ESTUDIO}/api/audios/resultado`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resultados }) });
  } finally {
    rodando = false;
  }
}
