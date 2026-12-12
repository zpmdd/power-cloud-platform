"""站点业务路由。统一入口在调用各模块之前校验角色与站点。"""
from . import (
    activity, assessments, assets, checklists, defects, equipment, evidence, generation,
    inspections, knowledge, metering, organization, production,
    reports, safety, sites, standards, terminals, tickets,
    training,
)

REGISTRY = {
    "activity": activity,
    "assessments": assessments,
    "assets": assets,
    "checklists": checklists,
    "defects": defects,
    "equipment": equipment,
    "evidence": evidence,
    "generation": generation,
    "inspections": inspections,
    "knowledge": knowledge,
    "metering": metering,
    "organization": organization,
    "production": production,
    "reports": reports,
    "safety": safety,
    "sites": sites,
    "standards": standards,
    "terminals": terminals,
    "tickets": tickets,
    "training": training,
}
