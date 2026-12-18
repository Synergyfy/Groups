import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  getResolvedCatalogPage,
  isPlatformAdminRole,
  mapRoleToSurface,
  resolveEffectivePageDecision,
} from "@247gbs/dashboard-access";
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard.js";
import { DashboardAccessService } from "./dashboard-access.service.js";
import { REQUIRE_DASHBOARD_PAGE } from "./require-dashboard-page.decorator.js";

@Injectable()
export class DashboardPageAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly dashboardAccess: DashboardAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const pageKey = this.reflector.getAllAndOverride<string>(
      REQUIRE_DASHBOARD_PAGE,
      [context.getHandler(), context.getClass()],
    );
    if (!pageKey) return true;

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const user = request.user;
    // Authentication and role guards run before this guard. If no user is
    // attached the route is public and must remain reachable.
    if (!user) return true;

    // Platform administrators are never subject to audience gates.
    if (isPlatformAdminRole(user.role)) return true;

    const surface = mapRoleToSurface(user.role);
    if (!surface) return true;

    const page = getResolvedCatalogPage(surface, pageKey);
    // A page key that does not belong to this audience must not block shared
    // endpoints. Normal role/ownership guards still apply.
    if (!page) return true;

    // Fail closed: if access state cannot be loaded this throws 503.
    const snapshot = await this.dashboardAccess.getSurfaceSnapshot(surface);
    const decision = resolveEffectivePageDecision(
      surface,
      snapshot.states,
      pageKey,
    );
    if (!decision || !decision.allowed) {
      throw new ForbiddenException({
        code: "DASHBOARD_PAGE_DISABLED",
        message: `${page.page.label} is currently unavailable for your account. Please contact your account manager for assistance.`,
        details: { pageKey },
        pageKey,
      });
    }

    return true;
  }
}
