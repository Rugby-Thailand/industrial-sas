import { api } from "../../../convex/_generated/api";
import { clientRef, typedClientRef, type RefValue } from "./clientRef";

export const fgRefs = Object.freeze({
  prepareSummaries: clientRef(api.finishedGoods.summaryMaintenance.prepare),
  resolveJobScanLocation: clientRef(api.finishedGoods.jobScanLocations.resolve),
  createJobScanLocation: clientRef(api.finishedGoods.jobScanLocations.create),
  jobScanLocationOptions: clientRef(api.finishedGoods.jobScanLocations.options),
  jobScanBuildingOptions: clientRef(
    api.finishedGoods.jobScanLocations.buildingOptions,
  ),
  searchJobScanLocations: clientRef(
    api.finishedGoods.jobScanLocations.searchPage,
  ),
  beginTicketUpload: clientRef(api.finishedGoods.attachments.beginUpload),
  finishTicketUpload: clientRef(api.finishedGoods.attachments.finishUpload),
  signTicketPhotoUrls: clientRef(
    api.finishedGoods.attachments.signTicketPhotoUrls,
  ),
  extractJobTicket: typedClientRef(api.finishedGoods.jobScans.extractJobTicket),
  readJobTicketForSearch: typedClientRef(
    api.finishedGoods.jobScans.readJobTicketForSearch,
  ),
  interpretJobScanSearch: typedClientRef(
    api.finishedGoods.jobScans.interpretJobScanSearch,
  ),
  proposeJobScanEdit: typedClientRef(
    api.finishedGoods.jobScans.proposeJobScanEdit,
  ),
  extractLocationLabel: clientRef(
    api.finishedGoods.locationImage.extractLocationLabel,
  ),
  updateJobScan: typedClientRef(api.finishedGoods.jobScans.updateJobScan),
  listJobScanCorrections: clientRef(
    api.finishedGoods.jobScans.listJobScanCorrections,
  ),
  saveJobScans: typedClientRef(api.finishedGoods.jobScans.saveJobScans),
  deleteJobScans: clientRef(api.finishedGoods.jobScans.deleteJobScans),
  shipJobScans: typedClientRef(api.finishedGoods.jobShipments.shipJobScans),
  jobRequirements: clientRef(api.finishedGoods.jobRequirements.forJobs),
  productRequirements: clientRef(api.finishedGoods.jobRequirements.forProduct),
  signProductPhotos: clientRef(
    api.finishedGoods.jobRequirements.signProductPhotos,
  ),
  returnJobScansToStock: typedClientRef(
    api.finishedGoods.jobShipments.returnJobScansToStock,
  ),
  assignJobScanLocation: clientRef(
    api.finishedGoods.jobScans.assignJobScanLocation,
  ),
  listJobScans: clientRef(api.finishedGoods.jobScans.listJobScans),
  cataloguePage: clientRef(api.finishedGoods.catalogue.page),
  catalogueSummary: clientRef(api.finishedGoods.catalogue.summary),
  productSummary: clientRef(api.finishedGoods.catalogue.productSummary),
  productBySku: clientRef(api.finishedGoods.catalogue.findSku),
  pageProductBatches: clientRef(api.finishedGoods.batches.pageProductBatches),
  pageLegacyUnits: clientRef(api.finishedGoods.batches.pageLegacyUnits),
  saveBatchDraft: clientRef(api.finishedGoods.batches.saveBatchDraft),
  commitBatch: clientRef(api.finishedGoods.batches.commitBatch),
  getBatch: clientRef(api.finishedGoods.batches.getBatch),
  getManagedBatch: clientRef(api.finishedGoods.batchManagement.get),
  replacementLabels: clientRef(
    api.finishedGoods.batchManagement.replacementLabels,
  ),
  repackAvailable: clientRef(api.finishedGoods.batchManagement.repackAvailable),
  pageBatchRevisions: clientRef(api.finishedGoods.batches.pageBatchRevisions),
  cancelLegacyUnit: clientRef(api.finishedGoods.batches.cancelLegacyUnit),
  getProduct: clientRef(api.finishedGoods.workflow.getProduct),
  getPallet: clientRef(api.finishedGoods.workflow.getPallet),
  saveProduct: clientRef(api.finishedGoods.workflow.saveProduct),
});
export type Product = NonNullable<RefValue<typeof fgRefs.getProduct>>;
type CataloguePage = RefValue<typeof fgRefs.cataloguePage>;
/** A hydrated product row of `finishedGoods/catalogue:page`, products tab. */
type CatalogueProduct = CataloguePage["products"][number];
/** A hydrated unit row of `finishedGoods/catalogue:page`, units tab. */
export type CatalogueUnit = CataloguePage["pallets"][number];
/**
 * What the catalogue table and mobile list render. Products are the stored
 * product rows; the catalogue's per-product summaries arrive separately
 * (`productSummaries`), so a row need not carry `summary`.
 */
export interface FinishedGoodsRows {
  readonly products: readonly Omit<CatalogueProduct, "summary">[];
  readonly pallets: readonly CatalogueUnit[];
}

export type ManagedBatch = NonNullable<RefValue<typeof fgRefs.getManagedBatch>>;
