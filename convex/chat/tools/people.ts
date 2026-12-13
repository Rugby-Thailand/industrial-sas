import { runAsMember } from "../../lib/tenantRunner";
import { hrReads } from "../../hr";
import { unwrap, status, type Input, type Card } from "./shared";
export async function people(input: Input): Promise<Card[]> {
  const { ctx, member, t, tool } = input;
  const unavailable = () => [
    { title: t("Unavailable", "ไม่มีข้อมูล"), lines: [], path: "/hr" },
  ];
  switch (tool) {
    case "myHr.clock": {
      const data = unwrap(await runAsMember(ctx, hrReads.today, {}, member));
      return [
        {
          title: status(input, data.state),
          lines: [input.today],
          path: "/hr/today",
        },
      ];
    }
    case "myHr.leave": {
      const data = unwrap(
        await runAsMember(ctx, hrReads.homeBalance, {}, member),
      );
      if (!data.ok) return unavailable();
      return [
        {
          title: t("Annual leave", "ลาพักร้อน"),
          lines: [(data.annualAvailable ?? "—") + t(" days", " วัน")],
          path: "/hr/leave",
        },
      ];
    }
    case "myHr.requests": {
      const data = unwrap(await runAsMember(ctx, hrReads.leave, {}, member));
      if (!data.ok) return unavailable();
      return data.requests.map((r) => ({
        title: r.from + " – " + r.to,
        lines: [status(input, r.status)],
        path: "/hr/leave/" + r._id,
      }));
    }
    case "myHr.corrections": {
      const data = unwrap(await runAsMember(ctx, hrReads.requests, {}, member));
      if (!data.ok) return unavailable();
      return data.items.map((r) => ({
        title: r.businessDate,
        lines: [status(input, r.status)],
        path: "/hr/requests/" + r.id,
      }));
    }
    case "waiting.leave": {
      const data = unwrap(await runAsMember(ctx, hrReads.queue, {}, member));
      if (!data.ok) return unavailable();
      return data.items.map((r) => ({
        title: r.employeeName,
        lines: [r.from + " – " + r.to, status(input, r.status)],
        path: "/hr/leave/review/" + r._id,
      }));
    }
    default: {
      const data = unwrap(
        await runAsMember(ctx, hrReads.announcements, {}, member),
      );
      if (!data.ok) return unavailable();
      return data.items.map(({ announcement: a }) => ({
        title: a.title,
        lines: [],
        path: "/hr/announcements/" + a._id,
      }));
    }
  }
}
