# Registro de validação manual

Este documento registra os fluxos exercitados manualmente no Obsidian Desktop
e no Android. Os resultados abaixo foram confirmados durante a validação do
MVP; não representam uma garantia sobre todos os dispositivos, versões do
Obsidian ou condições de rede possíveis.

## Resultado

Todos os cenários listados neste registro concluíram conforme esperado. Os
testes manuais complementam a suíte automatizada e não substituem os testes de
CI.

## Pareamento e primeiro sync

- Parear o Desktop e selecionar um Vault remoto existente: concluído.
- Iniciar o sync com arquivos locais e remotos: o plugin mostrou as opções de
  mesclar ou cancelar.
- Cancelar: os arquivos locais permaneceram e nenhum arquivo remoto foi
  importado.
- Repetir e escolher **Mesclar Vaults**: o sync concluiu, os arquivos locais e
  remotos foram preservados e a nota local apareceu no Android após o sync.

## Notas, renomeações e conflitos

- Criar e sincronizar uma nota Markdown no Desktop; receber a nota no Android:
  concluído.
- Editar a nota em ambos os dispositivos antes de sincronizar. O Android
  sincronizou primeiro; depois, o Desktop sincronizou. O conteúdo do Android
  permaneceu na nota principal e o conteúdo do Desktop foi preservado em uma
  cópia de conflito nos dois dispositivos.
- Exercitar uma exclusão concorrente com edição no outro dispositivo. O
  Desktop recebeu uma resolução pendente; **Manter versão do servidor**
  restaurou a nota com a edição mais recente do Android.
- Renomear a nota concorrentemente nos dois dispositivos. O Desktop recebeu
  uma resolução pendente; **Tentar novamente a alteração local** concluiu o
  sync, propagou o caminho escolhido pelo Desktop e removeu o caminho anterior
  no Android.

## Anexos binários

- Enviar um PNG e um PDF pelo Desktop. Os dois arquivos permaneceram no Vault
  local após o sync e chegaram ao Android; ambos abriram nos dispositivos.
- Renomear o PNG no Desktop: o Android recebeu o novo caminho e deixou de
  mostrar o caminho antigo.
- Substituir o conteúdo do PDF por uma segunda versão: o Android recebeu e
  abriu a versão atualizada.
- Excluir o PDF no Desktop: o Android removeu o PDF e manteve o PNG.

## Falta de rede e persistência local

- Desconectar a rede no Android e criar `Validação/offline.md`. O sync informou
  falha de conexão e a nota permaneceu no Vault.
- Fechar e reabrir completamente o Obsidian ainda offline: a nota permaneceu.
- Restaurar a rede e sincronizar: o sync concluiu e a nota chegou ao Desktop
  com o conteúdo esperado.

## Segurança local e renovação de credenciais

- Inspecionar `.obsidian/plugins/vault-sync/data.json` no Desktop. O estado de
  sincronização aparece no envelope `encryptedSyncState`, com `keyId`, `iv` e
  `ciphertext`; caminhos e conteúdo de notas, além dos valores dos tokens, não
  aparecem fora do ciphertext. O `keyId` e o `iv` são metadados visíveis.
- Aguardar a expiração natural do token de acesso não fez parte da validação.
  Para exercitar a renovação sem esperar, a expiração de acesso do dispositivo
  de teste foi antecipada no PostgreSQL, preservando o refresh token. O Desktop
  renovou as credenciais e sincronizou sem exigir novo pareamento.

## API e credenciais do servidor

Os fluxos administrativos e de API foram exercitados em um banco temporário
de validação, separado dos dados de uso. Os resultados confirmados foram:

- Após cinco senhas administrativas incorretas, novas tentativas receberam
  bloqueio HTTP 429, inclusive uma tentativa com a senha correta durante o
  bloqueio.
- Redefinir a senha pelo CLI permitiu autenticar com a nova senha, rejeitou a
  antiga e invalidou códigos de pareamento ainda não utilizados.
- O preflight CORS respondeu conforme esperado.
- Pareamento de dispositivo, criação de Vault e envio de nota Markdown
  concluíram com sucesso.
- Envio e download de arquivo binário preservaram os bytes exatos.
- Renovação e rotação de tokens, repetição idempotente da renovação, renovação
  após expiração do token de acesso e rejeição de refresh token expirado
  concluíram conforme esperado.
- Revogação de dispositivo e atualização idempotente de credenciais antigas
  também foram verificadas.

## Escopo e limites

Os fluxos acima foram verificados entre um Desktop e um Android. As versões
exatas do Obsidian e dos sistemas operacionais não foram registradas. A
validação não cobre toda combinação de dispositivo, falha de processo, rede ou
concorrência, nem substitui os testes automatizados de unidade, integração,
tipagem e build executados no fluxo de CI.
