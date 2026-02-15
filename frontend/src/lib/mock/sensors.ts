// src/lib/mock/sensors.ts

export type SensorSettings = {
  unit?: string;
  thresholdHigh?: number;
  thresholdLow?: number;
};

export type SensorMaster = {
  facilityName: string; // 工場
  areaName: string; // エリア（追加）
  lineName: string; // ライン（追加）

  sensorId: string;
  sensorName?: string;
  equipmentName: string;

  remark?: string; // 備考（追加）

  settings?: SensorSettings;
  updatedAt: string;
};

export const MOCK_SENSORS: SensorMaster[] = [
  {
    facilityName: "tokyo-factory",
    areaName: "A",
    lineName: "L1",
    sensorId: "SEN001",
    sensorName: "温度センサー",
    equipmentName: "Boiler-A1",
    remark: "定期点検: 毎月第1週",
    settings: { unit: "℃", thresholdHigh: 80, thresholdLow: 10 },
    updatedAt: "2025-12-19 06:00:00",
  },
  {
    facilityName: "tokyo-factory",
    areaName: "A",
    lineName: "L2",
    sensorId: "SEN002",
    sensorName: "圧力センサー",
    equipmentName: "Meter-X9",
    remark: "",
    settings: { unit: "kPa", thresholdHigh: 300, thresholdLow: 100 },
    updatedAt: "2025-12-19 07:00:00",
  },
  {
    facilityName: "osaka-plant",
    areaName: "B",
    lineName: "L1",
    sensorId: "SEN010",
    sensorName: "流量センサー",
    equipmentName: "Chiller-Z2",
    remark: "予備機あり",
    settings: { unit: "L/min", thresholdHigh: 500, thresholdLow: 50 },
    updatedAt: "2025-12-18 08:00:00",
  },
  {
    facilityName: "osaka-plant",
    areaName: "B",
    lineName: "L2",
    sensorId: "SEN011",
    sensorName: "温度センサー",
    equipmentName: "SEN011",
    remark: "機器名称未確定",
    settings: { unit: "℃" },
    updatedAt: "2025-12-18 09:00:00",
  },
  {
    facilityName: "nagoya-site",
    areaName: "C",
    lineName: "L3",
    sensorId: "SEN020",
    sensorName: "電力センサー",
    equipmentName: "Meter-K1",
    remark: "",
    settings: { unit: "kWh" },
    updatedAt: "2025-12-17 12:00:00",
  },
];

