# ADR 0002: Base da API e padrões de inicialização

- **Estado:** aceita para o MVP pessoal
- **Escopo:** API, modelo inicial de persistência, pareamento e descoberta de
  Vaults

## Decisões

1. Modelar um proprietário pessoal com vários dispositivos e Vaults. O banco
   mantém a relação com o proprietário para que a autorização de dispositivos
   e Vaults seja explícita.
2. Um comando executado no shell do servidor inicializa o proprietário e cria
   o único nome de usuário e senha administrativos. A senha é armazenada como
   hash scrypt; o CLI a solicita sem exibi-la no terminal e exige pelo menos
   12 caracteres. A página pública de instalação usa autenticação HTTP Basic
   para solicitar códigos de pareamento aleatórios, de uso único, que expiram
   em 10 minutos e são armazenados como hashes. O comando
   `pairing:create`, executado no shell do servidor, continua disponível como
   alternativa.
3. O pareamento bem-sucedido emite um token de acesso e um refresh token
   aleatórios para o dispositivo. O servidor guarda somente os hashes SHA-256.
   Tokens podem ser revogados pelo shell do servidor; seus prazos e rotação
   estão definidos no ADR 0005.
4. Armazenar o texto Markdown como texto PostgreSQL, com limite de 2 MiB em
   UTF-8 na entrada da API.
5. Normalizar caminhos relativos para Unicode NFC e `/`; rejeitar caminhos
   absolutos, barras invertidas, segmentos de travessia ou vazios e segmentos
   `.obsidian` ou `.trash`. Diferenciar maiúsculas e minúsculas nos caminhos.
   Manter tombstones e permitir reutilizar um caminho após a exclusão.
6. Gerar caminhos de cópias de conflito com hora UTC do servidor, rótulo do
   dispositivo sanitizado e sufixo do ID da operação. Acrescentar um contador
   se o caminho já existir.
7. Usar páginas de pull com 100 alterações por padrão e limite de 250.
8. Usar NestJS 11 e a linha estável do Prisma ORM 7; não adotar a versão
   candidata a lançamento do Prisma 8.

## Consequências

- Não há cadastro de usuário nem recuperação de conta por autoatendimento.
- Há uma conta administrativa por proprietário pessoal. As credenciais são
  informadas a cada solicitação de código de pareamento; não há sessão no
  navegador. O shell do servidor permite redefinir a senha pelo comando
  `admin:password-reset`.
- A autenticação administrativa permite cinco falhas em 15 minutos e bloqueia
  novas tentativas por 15 minutos. O estado do bloqueio fica no PostgreSQL.
- Tokens de acesso de dispositivos expiram em 15 minutos. Refresh tokens têm
  validade móvel de 30 dias e limite absoluto de 180 dias; cada uso os rotaciona.
- A API oferece verificações de disponibilidade, pareamento, criação e listagem
  de Vaults, envio idempotente de operações e pull limitado por cursor. O plugin
  apresenta conflitos de renomeação e exclusão nas configurações: a pessoa
  pode manter a versão do servidor ou tentar novamente a alteração local sobre
  a versão mais recente.
- As credenciais precisam trafegar por HTTPS fora do loopback. A terminação TLS
  faz parte da instalação do servidor próprio.
