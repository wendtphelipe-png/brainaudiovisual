// Lista as faixas de áudio de cada aula pronta da conferência do estúdio.
const v = require('D:/Projetos/BrainLingo/estudio/vimeo.js');
const t = v.lerToken('D:/Projetos/BrainLingo/estudio/dados');
const H = { Authorization: 'bearer ' + t, Accept: 'application/vnd.vimeo.*+json;version=3.4.9' };
(async () => {
  const c = await (await fetch('http://127.0.0.1:3050/api/conferencia')).json();
  for (const l of c.linhas.filter(l => l.estado === 'pronto' && l.chave.startsWith('vimeo:'))) {
    const id = l.chave.slice(6);
    const vid = await (await fetch(`https://api.vimeo.com/videos/${id}?fields=metadata.connections.versions.current_uri`, { headers: H })).json();
    const ver = vid.metadata.connections.versions.current_uri;
    const r = await (await fetch(`https://api.vimeo.com${ver}/audiotracks?fields=uri,language.code,name,active,created_time,upload.status,transcode.status`, { headers: H })).json();
    console.log(`\n${id} [original ${l.idioma}] ${l.titulo}`);
    for (const a of r.data || []) console.log('  ', a.language.code, a.name || '-', a.active ? 'ativa' : 'inativa', a.created_time || '', a.upload.status, a.transcode.status, a.uri.split('/').pop());
  }
})();
