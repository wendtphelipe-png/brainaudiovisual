# Brain Audiovisual: contexto para o Claude

Leia antes de qualquer tarefa. Atualizado em 28/10/2026.

## Quem e como falar
- Quem pede é o **Phelipe**, que não é programador. Responda em **português, com linguagem simples**, explicando o que mudou e o que ele precisa fazer.
- A **Brain Audiovisual** (BR.AIN) transmite cirurgias ao vivo e eventos médicos desde 2003. O contato comercial é o Thiago Magalhães Bramante.
- **Sem emojis.** Ícones são SVG no estilo Lucide.
- O design deve ser premium e não pode parecer template. Use o azul Brain `#3FA9F5`, o fundo azul-noite e a fonte Archivo. O âmbar `#FFB224` é só para tradução e dublagem ("no ar"). O logo é o **original** (o "B" de circuito, em degradê `#46C3EE` → `#3576C2`); o Thiago não quis trocar.
- Motores **gratuitos primeiro**; os pagos ficam para depois e só com a aprovação dele.

## Regras de segurança (sempre)
- **Nunca** ler, mostrar ou enviar ao git: `credentials.json`, `token.json`, `estudio/dados/` (token do Vimeo, cookies, fila) e `cabine/data/`.
- Nunca digitar senhas ou tokens. Logins são sempre feitos pelo Phelipe.
- Pergunte antes de ações destrutivas: apagar, `reset --hard`, mexer na VPS, apagar vídeos.
- Enviar para a `main` é permitido. **Toda mudança enviada vai para o ar sozinha** (veja "Publicação").
- Os commits terminam com a linha `Co-Authored-By` que o próprio Claude Code indicar.

## O que existe no repositório

| Pasta ou arquivo | O que é | Onde roda |
|---|---|---|
| `index.html` | Site público (PT/EN/ES), Área da equipe (login) e Hub. Arquivo único, grande | Hostinger (brainaudiovisual.com.br) |
| `cabine/` | **Cabine v2**: tradução simultânea ao vivo (cockpit, saídas por idioma, telão) | VPS (cabine.brainaudiovisual.com.br) |
| `estudio/` | **Estúdio de dublagem v2**: fila de vídeos → áudio dublado + legendas | **Só no PC do Phelipe** (precisa da placa de vídeo) |
| `design/` | Gerador do logo (`gerar-logo.js`) e os arquivos do logo | – |
| `deploy/vps/` | Instalação e atualização da cabine na VPS | VPS |
| `docs/` | Planos: `PLANO-TRADUCAO-AO-VIVO.md` e `PLANO-ESTUDIO-V2.md` | – |
| `site/img/` | Fotos do site | Hostinger |
| `audiovisual-edition/` | Estúdio **antigo**, guardado só como reserva. Não usar | – |
| `frontend/`, `backend/`, `server.js`, `*.php`, `backups/` | Sistema antigo (Antigravity). Não mexer sem pedido | – |

### Cabine v2 (`cabine/`)
- Servidor Node (porta 8790) com WebSocket (`ws`). Salas têm código e token. Os papéis são `cockpit` (operador), `monitor` (cockpit só de leitura, sem token), `saida` (um notebook por idioma, voz do Microsoft Edge) e `telao`.
- Arquivos principais: `server.js` (salas, rotas, `/saude`), `segmenter.js` (fecha frases estáveis), `translate.js` (Google gratuito, troca de endereço quando um falha e confere o idioma), `public/` (cockpit, saida, telao, inicio).
- Testes: `cd cabine && npm test`. Teste ponta a ponta: `npm run simular`.
- **`/demo` (`public/demo.html`, 17/12/2026): cabine de divulgação**, feita para ser filmada com o celular.
  - Logos da Brain e da BrainLingo. Três colunas coloridas (PT, EN, ES), cada uma com medidor de áudio e a legenda sendo escrita embaixo. No rodapé, os outros idiomas.
  - Cria uma sala sozinha (pede o código da equipe na VPS) e funciona como cockpit dela.
  - Só o medidor do idioma original mede som de verdade. Os das traduções são animação que pulsa enquanto o texto é escrito, porque não há voz traduzida nessa tela.
  - Logos da BrainLingo servidos de `design/logo/brainlingo-escuro.png` e `brainlingo-claro.png`, tirados de `design/brainlingo/BrainLingoPNG.zip`.
- Preferências de tela já pedidas:
  - nada de tempos ou números de bloco à mostra (ficam em "Detalhes");
  - frases grandes;
  - o mais novo embaixo;
  - telão com uma linha por idioma e texto corrido.

### Estúdio v2 (`estudio/`)
- `motor.js` faz o caminho inteiro:
  1. baixa o vídeo (yt-dlp, ou a API do Vimeo com token);
  2. transcreve com o **Whisper** (`transcrever.py`, faster-whisper large-v3-turbo na GTX 1070 Ti, int8), detectando o idioma sozinho;
  3. monta frases e legendas;
  4. traduz com o `../cabine/translate.js`;
  5. dubla com as vozes do Edge (`vozes.py`, edge-tts), com voz masculina ou feminina conforme a altura da voz original, ou com a voz clonada de quem fala (veja abaixo);
  6. encaixa cada fala no tempo original.
- **Saída por vídeo:** `PT/EN/ES.mp3` e `PT/EN/ES.vtt`. O idioma original usa o próprio áudio do vídeo. Tudo vai para `G:\Meu Drive\BR.AIN Dublagens\<título>\`.
- `server.js`: fila com 1 a 3 vídeos ao mesmo tempo (a placa transcreve um por vez), monitor do PC, árvore de pastas do Vimeo, histórico de processados e tela em `public/index.html`. Abre em http://127.0.0.1:3050.
- `trabalho.js`: um processo por vídeo, que permite cancelar.
- Para ligar:
  - O estúdio **liga sozinho com o Windows**. O atalho na pasta Inicializar é criado por `estudio\ligar-com-windows.ps1` e roda `ligar-estudio.vbs` sem janela.
  - O botão "Abrir estúdio" do Hub só abre http://127.0.0.1:3050.
  - Se precisar ligar à mão: dois cliques em `estudio\INICIAR-ESTUDIO.bat`.
  - O registro do servidor fica em `estudio\dados\servidor.log`.
- **Segurança para a fila nunca parar** (29/10/2026, depois que o estúdio caiu às 00:03 quando o backup estava lendo `dados/fila.json`):
  - `ligar-estudio.vbs` abre o `guardiao.js`, que liga o `server.js` e o religa se ele cair (10 s) ou travar (3 min sem responder). Só roda um guardião por vez (porta 3049). Registro em `estudio\guardiao.log`.
  - `server.js` não cai por erro inesperado (só anota no registro). Salvar arquivos espera se outro programa estiver lendo (`gravar`).
  - Vídeo que falha volta para a fila sozinho até 2 vezes antes de ficar em vermelho.
  - Se o estúdio cair, o `trabalho.js` encerra o Whisper e o ffmpeg que tinha aberto, e o vídeo recomeça do zero quando ele voltar.
  - O atalho `brain-estudio://` (`registrar-atalho.ps1`) continua registrado, mas o Chrome não o chamou nos testes, então o Hub não depende dele. O ambiente Python fica em `D:\Projetos\estudio-py` e os modelos em `D:\Projetos\estudio-modelos`, ambos fora do repositório.
- **Voz clonada** (opção "Voz do próprio professor" na tela, `vozes: 'clonada'`; na linha de comando, `--clonada`):
  - `voz_clonada.py` roda no ambiente `D:\Projetos\estudio-voz-py` (torch 2.7 cu128, o último que suporta a GTX 1070 Ti/sm_61). Os modelos ficam em `D:\Projetos\estudio-modelos` (`hub/` com o MOSS, `MOSS-TTS-Nano/` com o código, `spkrec-ecapa/`).
  - `falantes`: mede a voz de cada frase (ECAPA, SpeechBrain), agrupa por pessoa e recorta de 8 a 12 s de referência de cada uma.
  - `gerar`: dubla com a voz da pessoa (**MOSS-TTS-Nano**, Apache-2.0, na placa em float16), **em lotes de até 8 frases da mesma pessoa** (até 900 caracteres por lote, decodificando uma frase por vez; lote maior estourou a memória da placa). Encurta as pausas internas para 0,3 s (sem isso a dublagem atrasava). Uma aula sai em ~1× a duração do vídeo (12 min → 13–16 min; 27 min → 29 min).
  - Se o gerador cair (falta de RAM no PC, que tem 16 GB e o Chrome ocupa ~6 GB), o `motor.js` religa até 3 vezes com as falas que faltam. A fala que falhar mesmo assim sai com a voz do Edge, sem parar a fila. Se o ambiente faltar, o vídeo inteiro sai com o Edge.
  - Motores avaliados e descartados em 28/10/2026: VoxCPM2 (não cabe na placa de 8 GB nem na RAM), OmniVoice (licença não comercial), PocketTTS (pesos com acesso restrito no Hugging Face).
  - Clonar a voz de um professor exige autorização por escrito dele. Em 28/10/2026 o Phelipe confirmou que todos os professores atuais já autorizaram: não perguntar de novo.
- **Envio ao Vimeo e conferência** (desde 28/10/2026):
  - Quando um vídeo do Vimeo fica pronto, o `server.js` envia as legendas `PT/EN/ES.vtt` ao vídeo original, uma por vez (API texttracks, `vimeo.enviarLegenda`). Cada legenda fica ativa; depois o estúdio baixa de volta e confere o número de falas.
  - Registro em `estudio/dados/vimeo-envios.json` (o id da faixa que o estúdio criou; ao reenviar, só essa faixa é apagada e trocada).
  - Aba **Conferência** da tela: uma linha por aula da pasta de saída atual, com arquivos no Drive, legendas no Vimeo e áudio no Vimeo. Botões "Enviar pendentes" e "Conferir no Vimeo".
  - Depois de enviar, o estúdio desliga (não apaga) a legenda automática (IA) do Vimeo no idioma original (`*-x-autogen`).
  - **Áudios por idioma no Vimeo (funcionando desde 28/10/2026, depois que o Vimeo resolveu uma pane; chamado #28907962):**
    - A rota é `/videos/{id}/versions/{versão}/audiotracks` (versão = `metadata.connections.versions.current_uri`). O token do estúdio só **lê** e **apaga não testado**; criar e finalizar exigem o login do site. Não ler cookies para contornar isso.
    - **Automático:** a extensão `estudio/extensao-vimeo` (instalada "sem compactação" no Chrome do Phelipe, no perfil logado no Vimeo) pede `GET /api/audios/tarefas` ao estúdio a cada minuto, cria/finaliza/apaga as faixas com o login do site e devolve em `POST /api/audios/resultado`. O estúdio sobe o MP3 direto para o link do GCS (`vimeo.enviarGcs`) e confere o processamento pelo token (`vimeo.audios`). Estado em `vimeo-envios.json` → `audios[PT|EN|ES]`. A aba Conferência mostra o estado de cada áudio e se a extensão está em contato. Só o Chrome precisa estar aberto (não precisa de aba do Vimeo).
    - Manual (como foi feito antes da extensão), numa página `vimeo.com/manage/videos/...` pelo Claude in Chrome:
      1. Na página: JWT de `fetch('/_next/viewer').jwt`; `POST https://vimeo.com/api/v3/<versão>/audiotracks` com `Authorization: jwt ...` e o corpo `{language_code, type: 'main', name, upload: {approach: 'gcs', size, mime_type: 'audio/mpeg'}}`. Guarda `gcs_uid` no `sessionStorage`.
      2. A página envia um formulário (navegação normal, não fetch) para o receptor local `estudio/receptor-audio.js` (`127.0.0.1:8799`) com os links do GCS e os caminhos dos MP3. O receptor faz o PUT direto do PC (sem limite de tamanho, ~3 s por 30 MB) e devolve a página ao Vimeo (303). Fetch ou iframe para 127.0.0.1 são bloqueados pelo Chrome.
      3. De volta na página: `POST /api/v3/videos/{id}/upload_attempts/{gcs_uid}/complete` com `{title: ''}`. Processa em ~1 min.
    - Sobe só os 2 idiomas que não são o original. Faixas antigas (dublagens de maio) do mesmo idioma são apagadas **depois** que a nova fica "complete" (autorizado pelo Phelipe em 28/10/2026).
    - Para conferir as faixas de todas as aulas prontas: `node estudio/conferir-audios.js`.
    - Em 28/10/2026 as 6 primeiras aulas refeitas ficaram com as 2 faixas novas cada.
  - Em 28/10/2026 as 108 aulas do histórico foram refeitas com a voz clonada, 1 por vez, em `G:\Meu Drive\BR.AIN Dublagens - Voz clonada`.
- **O disco D: (HD antigo) está com setores defeituosos** (28/10/2026). O estúdio, os ambientes Python e os modelos estão nele. A saída vai para o Drive, então o resultado de cada aula fica seguro.
- **Na nuvem o estúdio não roda** (não tem placa de vídeo, Drive G: nem token). Lá dá para editar o código; para testar, peça ao Phelipe que rode no PC.
- **Reiniciar o estúdio derruba os vídeos em andamento**, que recomeçam do zero. Só reinicie com a fila parada ou com o aviso dele.

## Publicação (automática)
- **Site:** a Hostinger puxa a `main` sozinha (Auto Deployment do hPanel) em uns 20 segundos. O `index.html` tem um marcador `<!-- versao: ... -->`.
- **Cabine:** o GitHub Actions ("Deploy", `.github/workflows/deploy.yml`) roda **só quando muda** `cabine/**`, `deploy/vps/**` ou o próprio workflow.
  - Ele usa uma chave restrita que só executa `/usr/local/bin/brain-cabine-atualizar` na VPS (Ubuntu, Caddy, serviço systemd `brain-cabine`, dados em `/var/lib/brain-cabine`).
  - **Proteção de evento ao vivo:** se houver gente conectada (`/saude` informa as conexões), a atualização é recusada. Nunca force sem o Phelipe confirmar que não há evento.
  - Para conferir: `gh run list --workflow Deploy` e `curl https://cabine.brainaudiovisual.com.br/saude`.
- Repositório: `github.com/wendtphelipe-png/brainaudiovisual`.

## Pendências e ideias combinadas
- Estúdio:
  - **Desde 31/10/2026 o estúdio salva em `D:\Projetos\BR.AIN Dublagens`** (não mais no `G:\Meu Drive`, cuja cópia enchia o C:). As 108 aulas antigas (Neuropelveologia) continuam no G:; como a Conferência só mostra aulas da pasta de saída atual, elas saem da tela (para vê-las, trocar a saída de volta para `G:\Meu Drive\BR.AIN Dublagens`). Não apagar nada do G: sem perguntar.
  - **Envio para o Drive pronto, mas PAUSADO** (Drive sem espaço até o Phelipe pagar): `D:\Projetos\_ferramentas\enviar-dublagens.ps1` (rclone copy para `gdrive:BR.AIN Dublagens`, nunca apaga). Só roda se existir `D:\Projetos\_ferramentas\enviar-dublagens.LIGADO`. Quando ele der o ok: criar esse arquivo, rodar o script uma vez e agendar (ex.: a cada hora). O backup noturno também falha com o Drive cheio.
  - Fila de 31/10/2026: curso **EndometrioseOnline** (53 aulas, pastas 01 a 06 Mod + 1 solta).
  - 31/10/2026 18:53: o Phelipe reiniciou o PC e, durante o desligamento, o Windows recusou abrir processos (código 3221225794 = 0xC0000142); o estúdio marcou 42 aulas como erro em 1 segundo. Corrigido: processo que morre no primeiro minuto volta para a fila sem gastar tentativa e a fila espera 2 minutos (`esperarAte`). Vale a partir do próximo reinício do estúdio (o que está rodando foi ligado às 18:55).
  - Memória virtual: o `python.exe` chegou a ~31 GB de memória virtual e derrubou transcrições (código 1) em aulas longas de cirurgia ao vivo. Pagefile atual `C:\pagefile.sys 8192 16384` (limite total ~32 GB). Pedido ao Phelipe: aumentar o máximo para 24576 se o C: tiver espaço;
  - depois, o mesmo para o YouTube;
  - Vimeo com o inglês como áudio padrão: não há opção documentada. A ideia é gerar o vídeo com o inglês como áudio principal e usar "Substituir vídeo", com o português como faixa extra. Testar antes em UMA aula (legendas e faixas continuam?);
  - não usar a voz clonada na cabine ao vivo (aumenta o atraso). Para o atraso da cabine, o caminho é ajustar `cabine/segmenter.js`.
- Motores pagos, quando houver verba:
  - reconhecimento de fala com detecção de idioma: Soniox (~US$0,12/h + US$0,06/h por idioma) ou Deepgram Nova-3;
  - voz Azure (~US$0,90/h por idioma).
- Bugs conhecidos do sistema antigo: o overlay mostra o erro `currentAudienceLang is not defined`, e a senha da Área da equipe é conferida só no navegador (proteção fraca).
