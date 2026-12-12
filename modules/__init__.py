"""站点业务路由。统一入口在调用各模块之前校验角色与站点。"""
from . import assets, defects, inspections, production, reports, safety

REGISTRY = {
    "assets": assets,
    "defects": defects,
    "inspections": inspections,
    "production": production,
    "reports": reports,
    "safety": safety,
}
