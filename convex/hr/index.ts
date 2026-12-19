import { today, requests } from "./self";
import { self as announcements, recordReceipt } from "./announcements";
import {
  decide as decideLeave,
  detail as leaveDetail,
  homeBalance,
  queue,
  self as leave,
} from "./leave";
import { correctionAlertsPage, dayDetail, decideCorrection } from "./review";
export { HR_ACCESS_GATE, accessFacts as hrAccessFacts } from "./access";
export const hrReads = {
  today,
  requests,
  announcements,
  homeBalance,
  queue,
  leave,
  leaveDetail,
  correctionAlertsPage,
  dayDetail,
};
/** Staff LINE actions call these through runAsMember after a Confirm tap. */
export const hrWrites = { decideLeave, decideCorrection, recordReceipt };
