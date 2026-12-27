/** Customer helpers that other Convex features may call inside their own functions. */
export {
  customerReviewState,
  refreshCustomerLatestJob,
} from "./activitySummary";
export { resolveExactCustomerMatch } from "./matching";
export { signDocuments, signedDocument } from "./documents";
export { readWorkCustomers, workCustomer } from "./requirements";
export { canAccessWarehouse } from "./warehouseScope";
/** The local example data calls these as a member, the way the screens do. */
export { signDemoFunctions } from "./signDemoFunctions";
