import { companies, saveCompany, setCustomerSign } from "./signs";
import { createCustomer } from "./writes";

/** An object, not re-exports, so no function is registered a second time. */
export const signDemoFunctions = {
  companies,
  createCustomer,
  saveCompany,
  setCustomerSign,
};
