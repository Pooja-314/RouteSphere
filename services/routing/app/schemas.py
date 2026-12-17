from datetime import datetime

from pydantic import BaseModel, Field, model_validator


class Point(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class Vehicle(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    capacityKg: float = Field(gt=0, le=40000)


class Stop(Point):
    id: str = Field(min_length=1, max_length=64)
    demandKg: float = Field(ge=0, le=40000)
    windowStart: datetime | None = None
    windowEnd: datetime | None = None
    serviceMin: float = Field(default=5, ge=0, le=240)

    @model_validator(mode="after")
    def window_order(self):
        if self.windowStart and self.windowEnd and self.windowStart >= self.windowEnd:
            raise ValueError("windowStart must be before windowEnd")
        return self


class OptimizeRequest(BaseModel):
    depot: Point
    vehicles: list[Vehicle] = Field(min_length=1, max_length=20)
    stops: list[Stop] = Field(min_length=1, max_length=200)
    objective: str = Field(default="distance", pattern="^(distance|time)$")
    departAt: datetime

    @model_validator(mode="after")
    def unique_ids(self):
        if len({s.id for s in self.stops}) != len(self.stops):
            raise ValueError("stop ids must be unique")
        return self


class PathRequest(BaseModel):
    from_: Point = Field(alias="from")
    to: Point
    algorithm: str = Field(default="astar", pattern="^(astar|dijkstra)$")
    weight: str = Field(default="km", pattern="^(km|minutes)$")
