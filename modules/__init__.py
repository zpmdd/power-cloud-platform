"""站点业务路由。统一入口在调用各模块之前校验角色与站点。"""
from . import (
    assessments, assets, checklists, defects, equipment,
    inspections, knowledge, metering, organization, production,
    reports, safety, standards, terminals, tickets,
    training,
)

REGISTRY = {
    "assessments": assessments,
    "assets": assets,
    "checklists": checklists,
    "defects": defects,
    "equipment": equipment,
    "inspections": inspections,
    "knowledge": knowledge,
    "metering": metering,
    "organization": organization,
    "production": production,
    "reports": reports,
    "safety": safety,
    "standards": standards,
    "terminals": terminals,
    "tickets": tickets,
    "training": training,
}
