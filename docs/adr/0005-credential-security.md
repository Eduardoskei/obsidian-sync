# ADR 0005: Proteção de credenciais e dados locais

- **Estado:** aceita
- **Escopo:** autenticação administrativa, credenciais de dispositivos e dados
  locais do plugin

## Decisões

1. Contar falhas de autenticação administrativa no PostgreSQL por conta. Após
   cinco falhas em uma janela de 15 minutos, bloquear novas tentativas por 15
   minutos. Uma autenticação válida ou redefinição da senha limpa o estado.
2. Manter a senha administrativa derivada por scrypt. A redefinição acontece
   pelo CLI interativo do servidor; ela invalida códigos de pareamento não
   consumidos.
3. Emitir token de acesso válido por 15 minutos e refresh token com validade
   móvel de 30 dias e limite absoluto de 180 dias. Cada renovação troca ambos
   os tokens. O servidor persiste somente hashes para validação.
4. Identificar cada renovação por UUID. Para repetir a resposta quando ela se
   perde, cifrar temporariamente o par emitido com AES-256-GCM e uma chave
   `DEVICE_TOKEN_RESPONSE_KEY` estável de 32 bytes fornecida pelo ambiente.
   A resposta cifrada fica disponível por cinco minutos.
5. Trocar os tokens antigos dos dispositivos existentes na primeira abertura
   após a atualização do plugin, usando o token anterior e uma solicitação
   idempotente. Não exigir novo pareamento nessa migração. Não definir uma
   data-limite global para a troca; o proprietário pode revogar dispositivos
   que não forem atualizados.
6. Guardar tokens no `SecretStorage` do Obsidian. Cifrar com AES-GCM o estado
   local completo de sincronização, incluindo a outbox, usando uma chave
   aleatória mantida no `SecretStorage`.

## Consequências

- O proprietário precisa guardar `DEVICE_TOKEN_RESPONSE_KEY` e mantê-la
  estável entre deploys. A API não inicia se o valor não tiver exatamente 32
  bytes em Base64 URL.
- Se a resposta da renovação não puder ser repetida dentro de cinco minutos,
  será necessário parear o dispositivo novamente.
- A redefinição da senha requer acesso ao shell do servidor; não há recuperação
  pela página de instalação.
- Tokens antigos continuam autorizados até o dispositivo ser atualizado ou
  revogado manualmente. Um dispositivo que nunca atualizar não passa a usar os
  prazos novos por conta própria.
- O bloqueio por conta limita ataques de força bruta, mas uma pessoa externa
  também pode provocar bloqueio temporário com tentativas inválidas.
- A proteção local depende do `SecretStorage` oferecido pelo Obsidian e do
  isolamento da conta do sistema operacional. Ela não protege contra código
  malicioso executado dentro do Obsidian nem fornece criptografia de ponta a
  ponta.
