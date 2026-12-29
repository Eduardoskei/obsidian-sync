import { Body, Controller, Get, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req, Res, UseGuards, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiResponse, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { Response } from "express";
import { DeviceAuthGuard, type AuthenticatedRequest } from "../devices/device-auth.guard.js";
import { NotesService } from "./notes.service.js";
import { BinaryPushQueryDto, NoteSnapshotDto, OperationResultDto, PullNotesQueryDto, PullPageDto, PushNoteDto } from "./notes.dto.js";

@Controller("v1/vaults/:vaultId/notes")
@UseGuards(DeviceAuthGuard)
@ApiTags("notes")
@ApiBearerAuth("device-token")
export class NotesController {
  constructor(@Inject(NotesService) private readonly notes: NotesService) {}

  @Post("push")
  @ApiOperation({ summary: "Push one idempotent note operation", description: "Applies create, update, rename, or delete using optimistic note versions. Stale content updates are preserved as conflict copies; stale rename/delete operations require manual resolution." })
  @ApiParam({ name: "vaultId", description: "Target Vault ID.", format: "uuid" })
  @ApiBody({ type: PushNoteDto })
  @ApiCreatedResponse({ description: "The durable result, stored for exact retries by device and operation ID.", type: OperationResultDto })
  @ApiBadRequestResponse({ description: "The Vault ID or operation is malformed, the path is unsafe, or Markdown exceeds 2 MiB UTF-8." })
  @ApiUnauthorizedResponse({ description: "The device token is missing, invalid, or revoked." })
  @ApiNotFoundResponse({ description: "The Vault or target note is not available to this owner." })
  @ApiConflictResponse({ description: "The operation ID was already used for another Vault." })
  @ApiResponse({ status: 413, description: "The encoded request body exceeds the API request limit." })
  @ApiInternalServerErrorResponse({ description: "The operation could not be committed." })
  push(@Req() request: AuthenticatedRequest, @Param("vaultId", new ParseUUIDPipe()) vaultId: string, @Body(new ValidationPipe({ expectedType: PushNoteDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: PushNoteDto) {
    return this.notes.push(request.device, vaultId, body);
  }

  @Get("pull")
  @ApiOperation({ summary: "Pull a bounded page of committed note changes", description: "Returns changes after the supplied cursor through the highest committed cursor visible when the request begins." })
  @ApiParam({ name: "vaultId", description: "Target Vault ID.", format: "uuid" })
  @ApiQuery({ type: PullNotesQueryDto })
  @ApiOkResponse({ description: "Ordered replay-safe changes and cursor checkpoint metadata.", type: PullPageDto })
  @ApiBadRequestResponse({ description: "The Vault ID or cursor is invalid, or afterCursor is ahead of the current Vault cursor." })
  @ApiUnauthorizedResponse({ description: "The device token is missing, invalid, or revoked." })
  @ApiNotFoundResponse({ description: "The Vault is not available to this owner." })
  @ApiInternalServerErrorResponse({ description: "Changes could not be loaded." })
  pull(@Req() request: AuthenticatedRequest, @Param("vaultId", new ParseUUIDPipe()) vaultId: string, @Query(new ValidationPipe({ expectedType: PullNotesQueryDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) query: PullNotesQueryDto) {
    return this.notes.pull(request.device, vaultId, query);
  }

  @Post("files/push")
  @ApiOperation({ summary: "Push one idempotent binary Vault-file operation", description: "Uploads or changes one non-Markdown file using raw bytes. Binary content is limited to 50 MiB; rename and delete carry no bytes." })
  @ApiParam({ name: "vaultId", description: "Target Vault ID.", format: "uuid" })
  @ApiQuery({ type: BinaryPushQueryDto })
  @ApiConsumes("application/octet-stream")
  @ApiBody({ description: "Raw file bytes for create/update; empty body for rename/delete.", schema: { type: "string", format: "binary" } })
  @ApiCreatedResponse({ description: "The durable idempotent result for the binary file operation.", type: OperationResultDto })
  @ApiBadRequestResponse({ description: "Operation metadata, path, or body size is invalid." })
  @ApiUnauthorizedResponse({ description: "The device token is missing, invalid, or revoked." })
  @ApiNotFoundResponse({ description: "The Vault or target file is not available to this owner." })
  @ApiConflictResponse({ description: "The operation ID was already used for another Vault." })
  @ApiResponse({ status: 413, description: "The encoded request body exceeds the 50 MiB binary file limit." })
  @ApiInternalServerErrorResponse({ description: "The operation could not be committed." })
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
  @ApiOperation({ summary: "Download the current binary file content", description: "Returns exact stored bytes for an active binary file in the authenticated owner's Vault." })
  @ApiParam({ name: "vaultId", description: "Target Vault ID.", format: "uuid" })
  @ApiParam({ name: "noteId", description: "Stable binary file ID.", format: "uuid" })
  @ApiQuery({ name: "version", description: "Exact binary snapshot version returned by pull.", type: Number, example: 4, minimum: 1 })
  @ApiProduces("application/octet-stream")
  @ApiOkResponse({ description: "Raw file bytes.", schema: { type: "string", format: "binary" } })
  @ApiBadRequestResponse({ description: "A Vault or file identifier is malformed." })
  @ApiUnauthorizedResponse({ description: "The device token is missing, invalid, or revoked." })
  @ApiNotFoundResponse({ description: "The file is not an active binary file in this Vault." })
  @ApiConflictResponse({ description: "The file advanced after the pull snapshot; pull again to request its current version." })
  @ApiInternalServerErrorResponse({ description: "The file could not be loaded." })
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
