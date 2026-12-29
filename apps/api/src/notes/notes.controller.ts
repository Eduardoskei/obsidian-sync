import { Body, Controller, Get, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req, Res, UseGuards, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiResponse, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { Response } from "express";
import { DeviceAuthGuard, type AuthenticatedRequest } from "../devices/device-auth.guard.js";
import { NotesService } from "./notes.service.js";
import { BinaryPushQueryDto, NoteSnapshotDto, OperationResultDto, PullNotesQueryDto, PullPageDto, PushNoteDto } from "./notes.dto.js";

@Controller("v1/vaults/:vaultId/notes")
@UseGuards(DeviceAuthGuard)
@ApiTags("arquivos")
@ApiBearerAuth("device-token")
export class NotesController {
  constructor(@Inject(NotesService) private readonly notes: NotesService) {}

  @Post("push")
  @ApiOperation({ summary: "Envia uma operação idempotente de nota", description: "Aplica criação, alteração, renomeação ou exclusão usando versões otimistas da nota. Alterações de conteúdo com versão antiga são preservadas como cópias de conflito; renomeações e exclusões com versão antiga exigem resolução manual." })
  @ApiParam({ name: "vaultId", description: "ID do Vault de destino.", format: "uuid" })
  @ApiBody({ type: PushNoteDto })
  @ApiCreatedResponse({ description: "Resultado durável, armazenado para repetir exatamente a operação pelo dispositivo e pelo ID da operação.", type: OperationResultDto })
  @ApiBadRequestResponse({ description: "O ID do Vault ou a operação é inválido, o caminho não é seguro ou o Markdown excede 2 MiB em UTF-8." })
  @ApiUnauthorizedResponse({ description: "O token do dispositivo não foi informado, é inválido ou foi revogado." })
  @ApiNotFoundResponse({ description: "O Vault ou a nota de destino não está disponível para este proprietário." })
  @ApiConflictResponse({ description: "O ID da operação já foi usado em outro Vault." })
  @ApiResponse({ status: 413, description: "O corpo codificado da solicitação excede o limite da API." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível confirmar a operação." })
  push(@Req() request: AuthenticatedRequest, @Param("vaultId", new ParseUUIDPipe()) vaultId: string, @Body(new ValidationPipe({ expectedType: PushNoteDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: PushNoteDto) {
    return this.notes.push(request.device, vaultId, body);
  }

  @Get("pull")
  @ApiOperation({ summary: "Busca uma página limitada de alterações confirmadas", description: "Retorna as alterações posteriores ao cursor informado até o maior cursor confirmado visível no início da solicitação." })
  @ApiParam({ name: "vaultId", description: "ID do Vault de destino.", format: "uuid" })
  @ApiQuery({ type: PullNotesQueryDto })
  @ApiOkResponse({ description: "Alterações ordenadas e seguras para repetição, junto aos metadados de checkpoint do cursor.", type: PullPageDto })
  @ApiBadRequestResponse({ description: "O ID do Vault ou o cursor é inválido, ou `afterCursor` é maior que o cursor atual do Vault." })
  @ApiUnauthorizedResponse({ description: "O token do dispositivo não foi informado, é inválido ou foi revogado." })
  @ApiNotFoundResponse({ description: "O Vault não está disponível para este proprietário." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível carregar as alterações." })
  pull(@Req() request: AuthenticatedRequest, @Param("vaultId", new ParseUUIDPipe()) vaultId: string, @Query(new ValidationPipe({ expectedType: PullNotesQueryDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) query: PullNotesQueryDto) {
    return this.notes.pull(request.device, vaultId, query);
  }

  @Post("files/push")
  @ApiOperation({ summary: "Envia uma operação idempotente de arquivo binário", description: "Cria ou altera um arquivo que não seja Markdown usando bytes brutos. O conteúdo binário pode ter até 50 MiB; renomeações e exclusões não levam bytes." })
  @ApiParam({ name: "vaultId", description: "ID do Vault de destino.", format: "uuid" })
  @ApiQuery({ type: BinaryPushQueryDto })
  @ApiConsumes("application/octet-stream")
  @ApiBody({ description: "Bytes brutos do arquivo para criação ou alteração; corpo vazio para renomeação ou exclusão.", schema: { type: "string", format: "binary" } })
  @ApiCreatedResponse({ description: "Resultado idempotente durável da operação de arquivo binário.", type: OperationResultDto })
  @ApiBadRequestResponse({ description: "Os metadados da operação, o caminho ou o tamanho do corpo são inválidos." })
  @ApiUnauthorizedResponse({ description: "O token do dispositivo não foi informado, é inválido ou foi revogado." })
  @ApiNotFoundResponse({ description: "O Vault ou o arquivo de destino não está disponível para este proprietário." })
  @ApiConflictResponse({ description: "O ID da operação já foi usado em outro Vault." })
  @ApiResponse({ status: 413, description: "O corpo da solicitação excede o limite de 50 MiB para arquivos binários." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível confirmar a operação." })
  async pushBinary(
    @Req() request: AuthenticatedRequest,
    @Param("vaultId", new ParseUUIDPipe()) vaultId: string,
    @Query(new ValidationPipe({ expectedType: BinaryPushQueryDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) query: BinaryPushQueryDto,
    @Body() body: Buffer,
  ) {
    const operation: PushNoteDto = {
      opId: query.opId,
      noteId: query.noteId,
      kind: query.kind,
      baseVersion: query.kind === "create" ? null : query.baseVersion,
      ...(query.path ? { path: query.path } : {}),
    };
    return this.notes.pushBinary(request.device, vaultId, operation, body ?? Buffer.alloc(0));
  }

  @Get("files/:noteId/content")
  @ApiOperation({ summary: "Baixa o conteúdo atual de um arquivo binário", description: "Retorna os bytes exatos armazenados para um arquivo binário ativo no Vault do proprietário autenticado." })
  @ApiParam({ name: "vaultId", description: "ID do Vault de destino.", format: "uuid" })
  @ApiParam({ name: "noteId", description: "ID estável do arquivo binário.", format: "uuid" })
  @ApiQuery({ name: "version", description: "Versão exata do snapshot binário retornado pelo pull.", type: Number, example: 4, minimum: 1 })
  @ApiProduces("application/octet-stream")
  @ApiOkResponse({ description: "Bytes brutos do arquivo.", schema: { type: "string", format: "binary" } })
  @ApiBadRequestResponse({ description: "O identificador do Vault ou do arquivo é inválido." })
  @ApiUnauthorizedResponse({ description: "O token do dispositivo não foi informado, é inválido ou foi revogado." })
  @ApiNotFoundResponse({ description: "O arquivo não é um arquivo binário ativo neste Vault." })
  @ApiConflictResponse({ description: "O arquivo avançou após o snapshot do pull; faça pull novamente para solicitar a versão atual." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível carregar o arquivo." })
  async downloadBinary(
    @Req() request: AuthenticatedRequest,
    @Param("vaultId", new ParseUUIDPipe()) vaultId: string,
    @Param("noteId", new ParseUUIDPipe()) noteId: string,
    @Query("version", new ParseIntPipe()) version: number,
    @Res() response: Response,
  ): Promise<void> {
    const content = await this.notes.getBinary(request.device, vaultId, noteId, version);
    response.status(200).type("application/octet-stream").setHeader("Content-Length", String(content.byteLength)).send(Buffer.from(content));
  }
}
