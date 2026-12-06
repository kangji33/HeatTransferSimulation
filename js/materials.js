// 재료 물성치: 열전도율 k [W/(m·K)], 밀도 rho [kg/m³], 비열 cp [J/(kg·K)]
const MATERIALS = {
  concrete: { name: "콘크리트", k: 1.95, rho: 2240, cp: 900 },
  brick:    { name: "벽돌",     k: 0.90, rho: 1920, cp: 800 },
  granite:  { name: "화강암",   k: 2.90, rho: 2650, cp: 900 },
  marble:   { name: "대리석",   k: 2.77, rho: 2600, cp: 802 }
};
