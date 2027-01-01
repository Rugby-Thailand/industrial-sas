/** Customer helpers that other Convex features may call inside their own functions. */
export {
  customerReviewState,
  refreshCustomerLatestJob,
} from "./activitySummary";
export { resolveExactCustomerMatch } from "./matching";
export {
  finishUpload,
  removeDocument,
  signDocuments,
  signedDocument,
  startUpload,
  uploadStarted,
} from "./documents";
export { readWorkCustomers, workCustomer } from "./requirements";
export { canAccessWarehouse, readableProducts } from "./warehouseScope";
/** What one customer needs on the floor, for the page that chooses it. */
export { customerFloor } from "./validators";
/** The local example data calls these as a member, the way the screens do. */
export { signDemoFunctions } from "./signDemoFunctions";
