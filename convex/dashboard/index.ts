import { summary } from "./alerts";
import { late, soon } from "./delivery";
import { zones } from "./space";
import { aging } from "./stock";
/** Delivery-date ranges and warehouse limits, for other features' own reads. */
export {
  DUE_SOON,
  LATE,
  MAX_JOB_ROWS,
  daysInStock,
  jobsByDeliveryDate,
  palletJobsByUrgency,
  palletJobsDue,
  undatedJobs,
} from "./jobReads";
export { dashboardSettingsRow, rowsUpTo, settingsValues } from "./shared";
export { AGE_BUCKET_EDGES } from "./stock";
export const dashboardReads = { summary, late, soon, zones, aging };
