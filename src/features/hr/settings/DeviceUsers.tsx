"use client";

import { Unlink } from "lucide-react";
import { useId, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LocalPagination } from "@/components/system/LocalPagination";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import { HrPagedState, HrSearchField, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError, useHrError, WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import { Loaded } from "./Loaded";
import { useSettingsWords } from "./useSettingsWords";

interface DeviceUser {
  readonly id: string;
  readonly deviceUserCode: string;
  readonly employeeId: string;
  readonly employeeCode: string;
  readonly employeeName: string;
}
interface Device {
  readonly id: string;
  readonly name: string;
}

const PAGE = 20;

/** Whose number is whose on one device; each change is saved at once. */
export function DeviceUsers({
  siteId,
  device,
  onClose,
}: {
  readonly siteId: string;
  readonly device: Device | null;
  readonly onClose: () => void;
}) {
  const { t } = useSettingsWords();
  return (
    <Dialog
      open={device !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={t("close")} size="sm">
        <DialogHeader>
          <DialogTitle>
            {t("device.people", { name: device?.name ?? "" })}
          </DialogTitle>
        </DialogHeader>
        {device === null ? null : (
          <Users key={device.id} siteId={siteId} device={device} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Users({
  siteId,
  device,
}: {
  readonly siteId: string;
  readonly device: Device;
}) {
  const { t } = useSettingsWords();
  const { permissions } = useHrAccess();
  const outcome = useQuery(hrRefs.deviceUsers, { deviceId: device.id });
  const [chosenPage, setPage] = useState(1);
  return (
    <Loaded<{ readonly ok: true; readonly items: readonly DeviceUser[] }>
      outcome={outcome}
    >
      {({ items }) => {
        const page = Math.min(
          chosenPage,
          Math.max(1, Math.ceil(items.length / PAGE)),
        );
        return (
          <div className="grid gap-5">
            {permissions.includes(HR_CODES.peopleRead) ? (
              <AddUser siteId={siteId} device={device} users={items} />
            ) : (
              <p className="text-xs leading-5 text-muted">
                {t("device.noPeople")}
              </p>
            )}
            {items.length === 0 ? (
              <p className="text-sm leading-6 text-muted">
                {t("device.nobody")}
              </p>
            ) : (
              <RowList flush>
                {items.slice((page - 1) * PAGE, page * PAGE).map((user) => (
                  <UserRow key={user.id} device={device} user={user} />
                ))}
              </RowList>
            )}
            <LocalPagination
              page={page}
              pageSize={PAGE}
              count={items.length}
              onPrevious={() => setPage(page - 1)}
              onNext={() => setPage(page + 1)}
            />
          </div>
        );
      }}
    </Loaded>
  );
}

/** The number first, then the person: choosing the person saves it. */
function AddUser({
  siteId,
  device,
  users,
}: {
  readonly siteId: string;
  readonly device: Device;
  readonly users: readonly DeviceUser[];
}) {
  const { t } = useSettingsWords();
  const message = useHrError();
  const id = useId();
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [problem, setProblem] = useState<string>();
  const save = useMutation(hrRefs.saveDeviceUser);
  const write = useHrWrite(`device-user:${device.id}:add`);
  useDraftGuard(code !== "", () => setCode(""), write.pending);
  const { view, paging } = useHrPagedQuery(
    hrRefs.employeesPage,
    search === "" ? "skip" : { search, warehouseId: siteId },
    `device-users:${device.id}`,
  );
  const done = (state: typeof write.state) => {
    if (state.kind !== "SAVED") return;
    setCode("");
    setSearch("");
    document.getElementById(`${id}-code`)?.focus();
  };
  const choose = (employeeId: string) => {
    const deviceUserCode = code.trim();
    const taken = users.find((user) => user.deviceUserCode === deviceUserCode);
    const wrong =
      deviceUserCode === ""
        ? t("device.numberMissing")
        : taken === undefined
          ? undefined
          : t("device.numberTaken", { name: taken.employeeName });
    if (write.state.kind !== "IDLE") write.reset();
    setProblem(wrong);
    if (wrong !== undefined) {
      document.getElementById(`${id}-code`)?.focus();
      return;
    }
    void write
      .submit((requestId) =>
        save({
          requestId,
          deviceId: device.id,
          deviceUserCode,
          employeeId,
        } as never),
      )
      .then(done);
  };
  return (
    <div className="grid gap-4">
      <FormField
        id={`${id}-code`}
        label={t("device.number")}
        error={
          problem ??
          (write.state.kind === "REFUSED" &&
          write.state.field === "deviceUserCode"
            ? message(write.state.code)
            : undefined)
        }
      >
        {(field) => (
          <Input
            {...field}
            value={code}
            maxLength={60}
            autoComplete="off"
            spellCheck={false}
            disabled={write.locked}
            onChange={(event) => {
              if (write.state.kind !== "IDLE") write.reset();
              setProblem(undefined);
              setCode(event.target.value);
            }}
          />
        )}
      </FormField>
      <div className="grid gap-1">
        <HrSearchField
          id={`${id}-search`}
          label={t("device.search")}
          value={search}
          onSettled={setSearch}
          className="w-full"
        />
        {search === "" ? null : (
          <HrPagedState
            view={view}
            refused={(refusal) => <HrInlineError code={refusal} />}
          >
            {(_value, rows) =>
              rows.length === 0 ? (
                <p role="status" className="text-sm leading-6 text-muted">
                  {t("device.noMatch")}
                </p>
              ) : (
                <RowList flush>
                  {rows.map((person) => {
                    const own = users.find(
                      (user) => user.employeeId === person.id,
                    );
                    return (
                      <ListRow
                        key={person.id}
                        title={person.displayName}
                        facts={
                          own === undefined
                            ? person.code
                            : `${person.code} · ${t("device.has", { number: own.deviceUserCode })}`
                        }
                        arrow={false}
                        disabled={write.locked || own !== undefined}
                        onOpen={() => choose(person.id)}
                      />
                    );
                  })}
                </RowList>
              )
            }
          </HrPagedState>
        )}
        <CursorPagination {...paging} label={t("device.search")} />
      </div>
      {/* Whoever links numbers may not link the one that counts for them. */}
      {write.state.kind === "REFUSED" && write.state.code === "SELF_REVIEW" ? (
        <p role="alert" className="text-sm leading-6 text-danger">
          {t("device.notYourself")}
        </p>
      ) : (
        <WriteFeedback
          state={write.state}
          onRetry={() => void write.retry().then(done)}
        />
      )}
    </div>
  );
}

function UserRow({
  device,
  user,
}: {
  readonly device: Device;
  readonly user: DeviceUser;
}) {
  const { t } = useSettingsWords();
  const save = useMutation(hrRefs.saveDeviceUser);
  const write = useHrWrite(
    `device-user:${device.id}:${user.deviceUserCode}:remove`,
  );
  useDraftGuard(false, () => undefined, write.pending);
  return (
    <ListRow
      leading={
        <span className="min-w-10 text-sm font-semibold text-text tabular-nums">
          {user.deviceUserCode}
        </span>
      }
      title={<span className="font-normal">{user.employeeName}</span>}
      facts={user.employeeCode}
      actions={
        <IconButton
          label={t("device.unlink", { name: user.employeeName })}
          pending={write.pending}
          disabled={write.locked}
          onClick={() =>
            void write.submit((requestId) =>
              save({
                requestId,
                deviceId: device.id,
                deviceUserCode: user.deviceUserCode,
              } as never),
            )
          }
        >
          <Unlink aria-hidden="true" />
        </IconButton>
      }
      footer={
        <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
      }
    />
  );
}
