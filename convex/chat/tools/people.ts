import { runAsMember } from "../../lib/tenantRunner";
import { hrReads } from "../../hr";
import { actionButtons, unwrap, status, type Input, type Card } from "./shared";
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
          path: "/hr/requests?kind=leave",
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
      // A typed name narrows the team review to that person (4.11).
      const named = (name: string) =>
        !input.argument ||
        name.toLowerCase().includes(input.argument.toLowerCase());
      const data = unwrap(await runAsMember(ctx, hrReads.queue, {}, member));
      if (!data.ok) return unavailable();
      const leave: Card[] = data.items
        .filter((r: { employeeName: string }) => named(r.employeeName))
        .map(
          (r: {
            _id: string;
            employeeName: string;
            from: string;
            to: string;
            status: string;
          }) => ({
            title: r.employeeName,
            lines: [r.from + " – " + r.to, status(input, r.status)],
            path: "/hr/leave/review/" + r._id,
            ...(r.status === "PENDING"
              ? actionButtons(input, r._id, ["leave.approve", "leave.return"])
              : {}),
          }),
        );
      // Time corrections wait in the same team review (4.8).
      const alerts = unwrap(
        await runAsMember(ctx, hrReads.correctionAlertsPage, {}, member),
      );
      const corrections: Card[] = alerts.ok
        ? alerts.page
            .filter((r: { employeeName: string }) => named(r.employeeName))
            .map(
              (r: {
                employeeId: string;
                employeeName: string;
                businessDate: string;
              }) => ({
                title: r.employeeName,
                lines: [r.businessDate, t("Time correction", "แก้ไขเวลา")],
                path:
                  "/hr/review?employee=" +
                  r.employeeId +
                  "&date=" +
                  r.businessDate,
                ...actionButtons(input, r.employeeId + "~" + r.businessDate, [
                  "correction.certify",
                  "correction.return",
                ]),
              }),
            )
        : [];
      return [...leave, ...corrections];
    }
    default: {
      const data = unwrap(
        await runAsMember(ctx, hrReads.announcements, {}, member),
      );
      if (!data.ok) return unavailable();
      return data.items.map(
        ({
          announcement: a,
          receipt,
        }: {
          announcement: {
            _id: string;
            title: string;
            status: string;
            acknowledgmentRequired: boolean;
          };
          receipt: { acknowledgedAt?: number };
        }) => ({
          title: a.title,
          lines: [],
          path: "/hr/announcements/" + a._id,
          ...(a.acknowledgmentRequired &&
          a.status === "PUBLISHED" &&
          receipt.acknowledgedAt === undefined
            ? actionButtons(input, a._id, ["announcement.acknowledge"])
            : {}),
        }),
      );
    }
  }
}
