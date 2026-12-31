import type { BuiltInMapPackId } from '@/types/schema';

export interface BuiltInMapPackDef {
  id: BuiltInMapPackId;
  label: string;
  objectKey: string;
  availableProperties: string[];
  defaultMatchProperty: string;
  featureCount: number;
  subtitle: string;
}

export const BUILT_IN_MAP_PACKS: BuiltInMapPackDef[] = [
  {
    id: 'indonesia_38_prov',
    label: 'Indonesia (38 Provinces)',
    objectKey: 'indonesia-38-prov-topo',
    availableProperties: ['PROVINSI', 'id', 'KODE_PROV'],
    defaultMatchProperty: 'PROVINSI',
    featureCount: 38,
    subtitle: 'Includes all 6 Papua provinces (offline TopoJSON)',
  },
  {
    id: 'world_110m',
    label: 'World (177 Countries · 110m)',
    objectKey: 'countries',
    availableProperties: ['name', 'a3', 'id'],
    defaultMatchProperty: 'name',
    featureCount: 177,
    subtitle: 'visionscarto-world-atlas (ISO-A3 + numeric IDs)',
  },
];
