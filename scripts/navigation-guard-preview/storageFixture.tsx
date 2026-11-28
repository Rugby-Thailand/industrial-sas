"use client";
import {
  BuildingModelWorkspace,
  StorageBuildingCatalogue,
  StorageBuildingEditor,
} from "@/features/storageLayouts/StorageLayoutScreens";
import { fixtureBuilding, fixtureFloors } from "./storageFixtureData";
import { CatalogueWorkspaceContext } from "./storageWorkspaceStub";

export function StorageFixture() {
  return (
    <BuildingModelWorkspace building={fixtureBuilding} floors={fixtureFloors} />
  );
}

export function StorageCatalogueFixture() {
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <StorageBuildingCatalogue />
    </CatalogueWorkspaceContext.Provider>
  );
}

export function StorageBuildingFixture() {
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <StorageBuildingEditor buildingId={fixtureBuilding.buildingId} />
    </CatalogueWorkspaceContext.Provider>
  );
}
