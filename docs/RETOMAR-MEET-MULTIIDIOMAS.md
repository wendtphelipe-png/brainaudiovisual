# Retomar: tradução multi-idiomas pelo Google Meet

Ponto de partida para uma conversa nova. Escrito em 11/11/2026, no fim de uma
sessão longa sobre o Estúdio de dublagem. Leia também o `CLAUDE.md` da raiz
(regras de segurança, jeito de falar com o Phelipe, Cabine v2 e Estúdio v2).

## O pedido do Phelipe

A ideia original da BrainLingo era fazer a tradução simultânea **por meio do
Google Meet** (contas Google Workspace "Pro"), gerenciando as reuniões. Ficou
obsoleta e virou a Cabine v2. Com as atualizações recentes do Meet, ele vê a
chance de reativar essa linha como um novo ramo da BrainLingo / Brain
Audiovisual multi-idiomas.

## Primeiros passos sugeridos

1. **Pesquisar** (WebSearch, modo extended) o que o Google Meet oferece hoje.
   - Interesse principal: a tradução de fala em tempo real do Meet (Gemini), com os idiomas, planos e limites dela.
   - Ver também se há API oficial para pegar o áudio ou as legendas (Meet Media API, Meet REST API, legendas traduzidas) e quanto custa.
   - Não confiar em memória: isso muda rápido.
2. **Ler o código antigo** (lista abaixo) e o `agent.md`.
3. **Comparar** com a Cabine v2 (`cabine/`), que já funciona sem o Meet.
4. **Propor ao Phelipe um caminho**, com as opções e os prós e contras, antes de escrever código. Ele quer linguagem simples, sem emojis.

## Histórico da versão com Meet (git do repositório)

- **18/05/2026: primeira versão.**
  - Um robô (Playwright em modo headless) entrava na reunião do Meet e capturava o áudio traduzido.
  - O áudio era publicado no LiveKit (WebRTC). A plateia ouvia pelo celular.
  - Teve login Google (OAuth) e deploy na VPS por GitHub Actions.
  - Muitos commits foram tentativas de burlar o bloqueio do Google: plugin "stealth", user-agent falso, troca entre Firefox e Chromium.
- **28/09/2026: retomada.**
  - Rotação de várias contas Google Pro.
  - Reuniões com par de contas: uma fala e a outra recebe a tradução.
  - Fila de reuniões, com troca de sala sem corte.
  - Painel de administração e monitor de salas (`MeetingRoomMonitor`).
- **30/09/2026: fim da fase Meet.**
  - Foi feito o backup `backups/backup_meet_integration_v1/`: a tela completa com Meet, a rotação de contas, o VB-CABLE e o retorno por WebRTC.
  - Depois disso: "transição radical para sistema autônomo multilíngue sem Meet".
- **15/10/2026:** nasce a Cabine v2, a atual.

Comando útil: `git log --format='%h %ad %s' --date=short -i --grep='meet\|livekit\|bot'`

## Problemas registrados na época (`agent.md`)

- **A reunião caía em cerca de 1h30.** O diagnóstico provável era a expiração do token OAuth ou a sessão do navegador headless, e não um limite do Meet.
- **O Zoom era usado para levar o áudio à plateia.** Isso dava atraso de mais de 2 s e obrigava a plateia a instalar app.
- **Meta:** atraso máximo de 800 ms, por WebRTC, sem instalar nada. O caminho do aluno: QR Code, depois página, depois Play.

## Onde está o código antigo

| Caminho | O que é |
|---|---|
| `agent.md` | Briefing, regras e problemas da versão Meet |
| `backend/src/bot.ts`, `botManager.ts` | Robô que entra no Meet e publica no LiveKit |
| `backend/src/accountManager.ts`, `auth.ts` | Contas Google e rotação |
| `backend/src/sessionManager.ts`, `calendar.ts`, `index.ts` | Salas, fila de reuniões, agenda, rotas `/api/meetings` |
| `frontend/src/components/AdminMasterDashboard.tsx`, `MeetingRoomMonitor.tsx` | Painel e monitor de salas |
| `backups/backup_meet_integration_v1/index.meet_backup.html` | Tela completa da versão Meet (370 KB) |

O `CLAUDE.md` pede para não mexer no sistema antigo sem pedido. Para ler, tudo bem.

## Cuidados

- **Não voltar a burlar a segurança do Google** (stealth, user-agent falso): quebra fácil e arrisca bloquear as contas. Preferir recursos e APIs oficiais.
- **Nunca digitar senhas ou tokens.** Os logins são sempre feitos pelo Phelipe.
- **Não ler, mostrar nem enviar ao git:** `credentials.json`, `token.json`, `estudio/dados/` e `cabine/data/`.
- **O Estúdio de dublagem roda no PC do Phelipe** com fila de aulas. Não reiniciar o estúdio nem o PC durante esse trabalho.
