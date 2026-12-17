// Recebe (por POST de formulário, vindo da página do Vimeo) o link de envio do Google Cloud
// e sobe o arquivo de áudio direto do PC, sem limite de tamanho.
// Campos: link, arquivo (caminho local). Mostra o resultado numa página simples.
const http = require('http');
const fs = require('fs');
const PORTA = 8799;
const ultimo = {};

async function subir(link, arquivo) {
  const dados = fs.readFileSync(arquivo);
  const r = await fetch(link, {
    method: 'PUT',
    headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(dados.length), 'Content-Range': `bytes 0-${dados.length - 1}/${dados.length}` },
    body: dados,
  });
  return { status: r.status, tamanho: dados.length, resposta: (await r.text()).slice(0, 200) };
}

http.createServer((req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(ultimo)); }
  let corpo = '';
  req.on('data', c => corpo += c);
  req.on('end', async () => {
    const p = new URLSearchParams(corpo);
    const links = p.getAll('link'), arquivos = p.getAll('arquivo');
    let r;
    for (let i = 0; i < arquivos.length; i++) {
      console.log(new Date().toLocaleTimeString(), 'subindo', arquivos[i]);
      try { r = await subir(links[i], arquivos[i]); } catch (e) { r = { erro: e.message }; }
      Object.assign(ultimo, { [arquivos[i]]: r });
      console.log(new Date().toLocaleTimeString(), 'FIM', r.status || r.erro, r.tamanho || '');
    }
    const volta = p.get('volta');
    if (volta && volta.startsWith('https://vimeo.com/')) { res.writeHead(303, { Location: volta }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<p id="r">${r.status === 200 || r.status === 201 ? 'OK' : 'ERRO'} ${r.status || r.erro}</p>`);
  });
}).listen(PORTA, '127.0.0.1', () => console.log('receptor em', PORTA));
