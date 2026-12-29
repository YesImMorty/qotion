import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { EXPORT_LIMIT } from "../../../http/rate-limit.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import { servingHeaders } from "../../files/index.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { exportRouteSchemas as schemas } from "./route-schemas.ts";
import type { ExportArchive, ExportService } from "./service.ts";

export type ExportRoutesOptions = { exports: ExportService; access: WorkspaceAccess };

const BASE = "/api/v1/workspaces/:workspaceId";

export const exportRoutes: FastifyPluginAsync<ExportRoutesOptions> = async (app, { exports, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  // As for served files: the app-wide security hook runs first and would leave its own policy on the download.
  const archiveHeaders = new WeakMap<FastifyReply, Record<string, string>>();
  app.addHook("onSend", async (_req, reply, payload) => {
    const headers = archiveHeaders.get(reply);
    if (headers !== undefined && reply.statusCode === 200) reply.headers(headers);
    return payload;
  });
  const send = (reply: FastifyReply, { fileName, stream }: ExportArchive): FastifyReply => {
    const headers = { ...servingHeaders({ name: fileName, sniffedMime: null }), "Content-Type": "application/zip" };
    archiveHeaders.set(reply, headers);
    return reply.headers(headers).send(stream);
  };

  typed.get(`${BASE}/export`, { schema: schemas.exportWorkspace, exposeHeadRoute: false, config: { rateLimit: EXPORT_LIMIT } }, async (req, reply) => {
    const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
    return send(reply, await exports.workspace(ctx, undefined));
  });

  typed.get(`${BASE}/pages/:pageId/export`, { schema: schemas.exportPage, exposeHeadRoute: false, config: { rateLimit: EXPORT_LIMIT } }, async (req, reply) => {
    const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
    return send(reply, await exports.page(ctx, { pageId: req.params.pageId }));
  });
};
