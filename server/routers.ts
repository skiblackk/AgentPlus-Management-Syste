import { COOKIE_NAME } from "../shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { assistantRouter } from "./assistant";
import { businessRouter } from "./business";
import { peopleRouter } from "./people";
import { researchRouter } from "./research";
import { newsRouter } from "./news";
import { messagesRouter } from "./messages";
import { monitorRouter } from "./monitor";
import { infraRouter } from "./infra";
import { bkmRouter } from "./bkmBridge";
import { departmentsRouter } from "./departments";
import { employeesRouter } from "./employees";
import { tasksRouter } from "./tasks";
import { hrReportsRouter } from "./hrReports";
import { websiteRouter } from "./website";
import { siteRouter } from "./siteHistory";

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
  people: peopleRouter,
  research: researchRouter,
  news: newsRouter,
  messages: messagesRouter,
  monitor: monitorRouter,
  infra: infraRouter,
  bkm: bkmRouter,
  departments: departmentsRouter,
  employees: employeesRouter,
  tasks: tasksRouter,
  hrReports: hrReportsRouter,
  business: businessRouter,
  assistant: assistantRouter,
  website: websiteRouter,
  site: siteRouter,
});

export type AppRouter = typeof appRouter;
