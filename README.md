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

Após o primeiro login, o SelahSet cria `users/{uid}`. O onboarding cria ministérios em `churches/{id}` e códigos em `churchInvites/{code}`; cada código aponta para o ministério correspondente. O perfil do usuário guarda `churchId`, `churchName`, `churchRole` e, para quem criou o ministério, `inviteCode`. Configure as regras do Firestore para validar a propriedade/membership em `users` e `churches`, e permitir a leitura de convites por usuários autenticados; não libere acesso irrestrito às coleções.

## Build e GitHub Pages

```sh
npm run build
npm run preview
```

O site é compilado com base `/selahset-app/`. O workflow `.github/workflows/deploy.yml` publica `dist` no GitHub Pages após pushes para `main` ou execução manual.

> O arquivo de origem contém os campos de cifra, mas os 516 registros estão atualmente sem cifras (`cifra: null`). A exibição e transposição de acordes dependem da inclusão de cifras no conteúdo-fonte.
