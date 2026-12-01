import { Type } from "class-transformer";
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export class PassQuotasDto {
  @IsOptional() @IsInt() @Min(-1) maxGroups?: number;
  @IsOptional() @IsInt() @Min(-1) maxCircles?: number;
  @IsOptional() @IsInt() @Min(-1) maxTeamMembers?: number;
  @IsOptional() @IsInt() @Min(-1) monthlyPoints?: number;
}

export class PassConfigurationDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => PassQuotasDto)
  quotas?: PassQuotasDto;

  @IsOptional()
  @IsObject()
  featureFlags?: Record<string, boolean>;

  @IsOptional()
  @IsString({ each: true })
  disabledNavIds?: string[];
}

export class CreatePassPlanDto {
  @IsString() @MaxLength(120) name!: string;
  @IsString() @MaxLength(140) @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: "Slug must use lowercase letters, numbers and dashes.",
  })
  slug!: string;

  /**
   * Stable id published to Central Hub. Defaults to the slug. Once a pass has
   * been bundled upstream this value must not change.
   */
  @IsOptional()
  @IsString()
  @MaxLength(140)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: "Central Hub ID must use lowercase letters, numbers and dashes.",
  })
  externalId?: string;

  @IsOptional() @IsString() @MaxLength(600) description?: string;

  @IsInt() @Min(0) @Max(10_000_000) priceMinor!: number;

  @IsOptional() @IsIn(["GBP"]) currency?: string;

  @IsInt() @Min(1) @Max(3650) durationDays!: number;

  @IsOptional() @IsString({ each: true }) features?: string[];

  @ValidateNested()
  @Type(() => PassConfigurationDto)
  configuration!: PassConfigurationDto;

  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() purchaseEnabled?: boolean;
  @IsOptional() @IsBoolean() codeRedemptionEnabled?: boolean;
  /** Accepted for UI symmetry; create has no existing grants to update. */
  @IsOptional() @IsBoolean() propagateToActiveGrants?: boolean;
}

export class UpdatePassPlanDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(140) slug?: string;
  @IsOptional() @IsString() @MaxLength(600) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) priceMinor?: number;
  @IsOptional() @IsIn(["GBP"]) currency?: string;
  @IsOptional() @IsInt() @Min(1) @Max(3650) durationDays?: number;
  @IsOptional() @IsString({ each: true }) features?: string[];
  @IsOptional()
  @ValidateNested()
  @Type(() => PassConfigurationDto)
  configuration?: PassConfigurationDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() purchaseEnabled?: boolean;
  @IsOptional() @IsBoolean() codeRedemptionEnabled?: boolean;
  /** Explicit opt-in to rewrite active grants with this configuration. */
  @IsOptional() @IsBoolean() propagateToActiveGrants?: boolean;
}

export class GeneratePassCodesDto {
  @IsUUID() planId!: string;

  @IsOptional() @IsInt() @Min(1) @Max(500) quantity?: number;

  @IsOptional() @IsEmail() @MaxLength(191) assignedEmail?: string;
  @IsOptional() @IsString() @MaxLength(191) assignedBusinessId?: string;
  @IsOptional() @IsBoolean() restrictToAssignedUser?: boolean;

  @IsOptional() @IsInt() @Min(1) @Max(1000) maxUses?: number;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class UpdatePassCodeDto {
  @IsOptional() @IsIn(["ACTIVE", "EXHAUSTED", "REVOKED", "EXPIRED"]) status?: string;
  @IsOptional() @IsEmail() @MaxLength(191) assignedEmail?: string;
  @IsOptional() @IsString() @MaxLength(191) assignedBusinessId?: string;
  @IsOptional() @IsBoolean() restrictToAssignedUser?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1000) maxUses?: number;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class PurchasePassDto {
  @IsUUID() passPlanId!: string;

  @IsIn(["STRIPE", "PAYPAL", "WALLET"]) method!: string;

  /** NOW starts the clock now, AFTER_PLAN at the current plan/pass expiry. */
  @IsIn(["NOW", "AFTER_PLAN", "CODE"]) activation!: "NOW" | "AFTER_PLAN" | "CODE";

  @IsOptional() @IsString() @MaxLength(191) checkoutRef?: string;
}

export class ConfirmPassPurchaseDto {
  @IsUUID() paymentId!: string;
}

export class RedeemPassCodeDto {
  @IsString() @MaxLength(40) code!: string;
}

export class GrantPassDto {
  @IsString() businessId!: string;
  @IsUUID() passPlanId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(3650) durationDays?: number;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsISO8601() startsAt?: string;
}

export class RevokePassGrantDto {
  @IsString() @MaxLength(500) reason!: string;
}

export class PassListQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() source?: string;
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
