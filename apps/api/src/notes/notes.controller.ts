import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { DeviceAuthGuard, type AuthenticatedRequest } from "../devices/device-auth.guard.js";
import { NotesService } from "./notes.service.js";
import { NoteSnapshotDto, OperationResultDto, PullNotesQueryDto, PullPageDto, PushNoteDto } from "./notes.dto.js";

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
}
