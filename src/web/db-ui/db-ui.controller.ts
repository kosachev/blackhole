import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Optional,
  Post,
  Put,
  Query,
  Req,
  ServiceUnavailableException,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CdekStuckCheckService } from "../../cdek/cdek-stuck-check.service";
import { DEFAULT_AMO_STATUSES } from "../../cdek/cdek-stuck-check.types";
import { GlobalExceptionFilter } from "../../utils/global-exception.filter";
import { DbUiService } from "./db-ui.service";
import { DeliveryPriceService } from "../shared/delivery-price.service";

import { DbUiAuthGuard, dbUiScope, type DbUiRequest } from "./auth/db-ui-auth.guard";
import { DbUiAuthService } from "./auth/db-ui-auth.service";

@Controller("web/db_ui")
@UseFilters(GlobalExceptionFilter)
@UseGuards(DbUiAuthGuard)
export class DbUiController {
  constructor(
    private readonly dbUi: DbUiService,
    private readonly config: ConfigService,
    private readonly deliveryPrice: DeliveryPriceService,
    private readonly auth: DbUiAuthService,
    @Optional() private readonly cdekStuck?: CdekStuckCheckService,
  ) {}

  @Get("kpi")
  @Header("Cache-Control", "no-store")
  getKpi(@Req() request: DbUiRequest) {
    const scope = dbUiScope(request);
    return this.dbUi.getKpi(scope.users ?? undefined);
  }

  @Get("cdek-delta")
  @Header("Cache-Control", "no-store")
  getCdekDelta(@Req() request: DbUiRequest, @Query("from") from?: string, @Query("to") to?: string) {
    if (!dbUiScope(request).admin) throw new ForbiddenException();
    const maxAddition = Number(this.config.get("CDEK_MAX_PRICE_ADDITION"));
    return {
      ...this.dbUi.getCdekDelta(from, to),
      maxAddition: Number.isFinite(maxAddition) ? maxAddition : null,
      finalAddition: this.deliveryPrice.getCdekPriceAddition(),
    };
  }

  @Post("guest")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  createGuest(
    @Req() request: DbUiRequest,
    @Body() body: { manager?: unknown; users?: unknown; settings?: unknown } | null,
  ) {
    if (!dbUiScope(request).admin) throw new ForbiddenException();
    return { token: this.auth.issueGuest(body?.manager, body?.users, body?.settings) };
  }

  @Get("cdek-hangs")
  @Header("Cache-Control", "no-store")
  getCdekHangs(@Req() request: DbUiRequest, @Query("amoStatuses") amoStatusesRaw?: string) {
    if (!dbUiScope(request).admin) throw new ForbiddenException();
    if (!this.cdekStuck) {
      throw new ServiceUnavailableException("CDEK stuck check is unavailable in local mode");
    }
    const amoStatuses = parseAmoStatusesQuery(amoStatusesRaw);
    return this.cdekStuck.checkNow(amoStatuses);
  }

  @Get("cdek-hangs/settings")
  @Header("Cache-Control", "no-store")
  getCdekHangsSettings(@Req() request: DbUiRequest) {
    if (!dbUiScope(request).admin) throw new ForbiddenException();
    return this.dbUi.getCdekHangsSettings();
  }

  @Put("cdek-hangs/settings")
  @Header("Cache-Control", "no-store")
  saveCdekHangsSettings(@Req() request: DbUiRequest, @Body() body: unknown) {
    if (!dbUiScope(request).admin) throw new ForbiddenException();
    const saved = this.dbUi.saveCdekHangsSettings(body);
    this.cdekStuck?.syncSchedule();
    return saved;
  }
}

function parseAmoStatusesQuery(raw?: string): number[] {
  if (raw === undefined || raw.trim() === "") return [...DEFAULT_AMO_STATUSES];
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return [...DEFAULT_AMO_STATUSES];
  const ids: number[] = [];
  for (const part of parts) {
    const num = Number(part);
    if (!Number.isInteger(num) || num <= 0) {
      throw new BadRequestException(`Invalid amoCRM status ID: ${part}`);
    }
    if (!ids.includes(num)) ids.push(num);
  }
  return ids;
}
