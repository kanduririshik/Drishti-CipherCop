import type {
  GeospatialCamerasResponse,
  GeospatialIncidentsResponse,
  GeospatialZonesResponse,
} from "../types";
import { apiClient } from "./client";

export const geospatialService = {
  getCameras: async (): Promise<GeospatialCamerasResponse> => {
    const { data } = await apiClient.get<GeospatialCamerasResponse>("/geospatial/cameras");
    return data;
  },

  getIncidents: async (): Promise<GeospatialIncidentsResponse> => {
    const { data } = await apiClient.get<GeospatialIncidentsResponse>("/geospatial/incidents");
    return data;
  },

  getZones: async (): Promise<GeospatialZonesResponse> => {
    const { data } = await apiClient.get<GeospatialZonesResponse>("/geospatial/zones");
    return data;
  },
};
