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
3. O pareamento bem-sucedido emite um token bearer aleatório para o dispositivo.
   O servidor guarda somente o hash SHA-256. Tokens podem ser revogados pelo
   shell do servidor e não expiram automaticamente no MVP pessoal.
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
  navegador nem comando para recuperar a senha.
- Tentativas de senha administrativa não têm limite de frequência nesta etapa.
- Um token de dispositivo roubado continua válido até ser revogado.
- A API oferece verificações de disponibilidade, pareamento, criação e listagem
  de Vaults, envio idempotente de operações e pull limitado por cursor. O plugin
  apresenta conflitos de renomeação e exclusão nas configurações: a pessoa
  pode manter a versão do servidor ou tentar novamente a alteração local sobre
  a versão mais recente.
- As credenciais precisam trafegar por HTTPS fora do loopback. A terminação TLS
  faz parte da instalação do servidor próprio.
