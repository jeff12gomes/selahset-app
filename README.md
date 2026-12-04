# SelahSet

Hinário digital offline com 516 hinos e cânticos. O catálogo permite pesquisar por número, título, letra, autor e assunto; abrir as letras e salvar favoritos neste dispositivo.

## Desenvolvimento

```sh
npm ci
npm run dev
```

O catálogo está em `data/hinario.json` e é incluído no bundle para leitura offline. Os ícones PNG em `public/icons/` e `public/apple-touch-icon.png` são gerados pelo script `npm run icons`.

## Firebase

Adicione as seis variáveis abaixo a um arquivo `.env.local` para habilitar login, cadastro e redefinição de senha. O arquivo não deve ser versionado.

```dotenv
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

O Firestore usa o banco nomeado `selahset-database` com persistência offline e gerenciamento de múltiplas abas. No GitHub Actions, configure os mesmos nomes como secrets do repositório para o workflow de deploy.

Após o primeiro login, o SelahSet cria `users/{uid}`. O perfil guarda `churchId` (ministério ativo/principal) e `churchIds` (vínculos), além de `churchName`, `churchRole` e `inviteCode` para compatibilidade. Os ministérios ficam em `churches/{churchId}` e os convites em `churchInvites/{code}`; cada convite aponta para o ministério correspondente.

Os links diretos de convite usam o formato `/selahset-app/{codigo}`. Ao abri-los, o código é validado no Firestore e mantido na sessão até o cadastro ou confirmação de entrada no ministério.

O painel inicial lê `churches/{churchId}/members`, `servicePlans`, `schedules`, `unavailabilities`, `songs` (com compatibilidade para a coleção legada `repertoire`), `announcements` e `messages`. Planos de culto usam `titulo`, `data` (`YYYY-MM-DD`), `horario` e `observacoes`. Cada atribuição em `schedules` referencia `servicePlanId` e contém `memberId`, `memberName`, `role`, `date`, `title`, `time` e `response`; recusas podem incluir `responseReason`. Indisponibilidades usam documentos `{uid}_{YYYY-MM-DD}` com `memberId`, `memberName`, `date`, `period` (`Dia todo`, `Manhã` ou `Noite`) e `reason`. Músicas em `songs` usam `title`, `artist`, `originalKey`, `bpm`, `classification`, `chordPro`, `youtubeUrl`, `spotifyUrl`, `sourceHymnNumber`, `active`, `createdBy` e `createdAt`; classificações personalizadas em `classifications` usam `name`, `createdBy` e `createdAt`. O roteiro ordenado de cada culto fica em `servicePlans/{servicePlanId}/setlist`, com itens `song` ou `moment`, `order`, `duration`, `targetKey` e notas técnicas por equipe. Mensagens em `messages` usam `senderId`, `senderName`, `senderRole`, `text`, `attachment`, `pinned` e `createdAt`; o último acesso por usuário/ministério é guardado localmente em `selahset-messages-last-read:{uid}:{churchId}`. Membros podem ter `name`, `email`, `birthDate` (`YYYY-MM-DD`), `canManageSongs` e campos de indisponibilidade legados; avisos usam `title`, `message`, `pinned`, `createdAt` e `createdBy`. As regras do Firestore devem validar o vínculo ao ministério, restringir classificações e roteiros à liderança, autorizar gravação de músicas apenas para liderança ou membros com `canManageSongs == true`, permitir o canal a integrantes vinculados e restringir fixação/exclusão conforme autoria e liderança; não libere acesso irrestrito às coleções.

Os documentos de `members/{uid}` mantêm `name`/`nome`, `email`, `funcoes` (array), `perfil` (`lider` ou `membro`), `role` (compatibilidade de autorização), `ativo` e `birthDate` opcional. O criador é gravado como líder e documentos ausentes de membros vinculados são reparados no carregamento do perfil. Funções personalizadas em `roles` usam `name`, `createdBy` e `createdAt`; modelos em `templates` guardam `title` e itens ordenados `{kind, title, duration}` e podem ser aplicados ao criar uma escala. Remover membro inativo também remove o vínculo correspondente de `users/{uid}.churchIds`. As regras do Firestore devem permitir essas operações apenas a integrantes autorizados e à liderança, conforme o tipo de dado.

## Build e GitHub Pages

```sh
npm run build
npm run preview
```

O site é compilado com base `/selahset-app/`. O arquivo `public/404.html` encaminha links com código de convite ao app; o workflow `.github/workflows/deploy.yml` publica `dist` no GitHub Pages após pushes para `main` ou execução manual.

> O arquivo de origem contém os campos de cifra, mas os 516 registros estão atualmente sem cifras (`cifra: null`). A exibição e transposição de acordes dependem da inclusão de cifras no conteúdo-fonte.
