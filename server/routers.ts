import { COOKIE_NAME } from "../shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { assistantRouter } from "./assistant";
import { businessRouter } from "./business";
import { workRouter } from "./work";
import { peopleRouter } from "./people";
import { researchRouter } from "./research";
import { messagesRouter } from "./messages";
import { monitorRouter } from "./monitor";

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),
  work: workRouter,
  people: peopleRouter,
  research: researchRouter,
  messages: messagesRouter,
  monitor: monitorRouter,
  business: businessRouter,
  assistant: assistantRouter,
});

export type AppRouter = typeof appRouter;
