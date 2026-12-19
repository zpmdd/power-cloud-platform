"""站点业务路由。统一入口在调用各模块之前校验角色与站点。"""
from . import (
    activity, aerial, assessments, assets, checklists, defects, equipment, evidence, exchange, generation,
    imagery, inspections, knowledge, metering, organization, permit_drills, production,
    reports, safety, sites, standards, survey_reports, terminals, tickets,
    training,
)

# 以下模块同时保存角色与登录身份，并在恢复时重放各自的记录。
ACTOR_MODULES = {
    "aerial": aerial,
    "exchange": exchange,
    "imagery": imagery,
    "permit-drills": permit_drills,
}

REGISTRY = {
    **ACTOR_MODULES,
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
    "survey-reports": survey_reports,
    "safety": safety,
    "sites": sites,
    "standards": standards,
    "terminals": terminals,
    "tickets": tickets,
    "training": training,
}
