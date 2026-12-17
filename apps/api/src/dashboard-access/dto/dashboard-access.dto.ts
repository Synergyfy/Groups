import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export const DASHBOARD_SURFACES = ["business", "consumer"] as const;
export const DASHBOARD_ENTITY_TYPES = ["section", "page"] as const;

export class DashboardAccessChangeDto {
  @IsIn(DASHBOARD_SURFACES)
  surface!: "business" | "consumer";

  @IsIn(DASHBOARD_ENTITY_TYPES)
  entityType!: "section" | "page";

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  entityKey!: string;

  @IsBoolean()
  enabled!: boolean;
}

export class DashboardAccessPreviewDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DashboardAccessChangeDto)
  changes!: DashboardAccessChangeDto[];
}

export class DashboardAccessSaveDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  catalogVersion!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DashboardAccessChangeDto)
  changes!: DashboardAccessChangeDto[];
}

export class DashboardAccessAuditQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class PreviewTokenVerifyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token!: string;
}
