from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ProjectBase(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=5000)
    research_question: str = Field(default="", max_length=5000)
    research_field: str = Field(default="", max_length=120)
    author: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=20000)


class ProjectCreate(ProjectBase):
    pass


class ProjectUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=5000)
    research_question: str | None = Field(default=None, max_length=5000)
    research_field: str | None = Field(default=None, max_length=120)
    author: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=20000)
    status: Literal["active", "archived"] | None = None

    @model_validator(mode="after")
    def reject_explicit_nulls(self):
        if any(getattr(self, field) is None for field in self.model_fields_set):
            raise ValueError("Updated project fields cannot be null.")
        return self


class ProjectOut(ProjectBase):
    model_config = ConfigDict(from_attributes=True)

    id: str
    status: str
    created_at: str
    updated_at: str
    dataset_count: int
    experiment_count: int


class ExperimentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=5000)
    dataset_id: str
    target_column: str = Field(min_length=1, max_length=255)
    algorithm: Literal["logistic_regression", "linear_svc"] = "logistic_regression"
    text_column: str | None = Field(default=None, max_length=255)
    random_seed: int = Field(default=42, ge=0, le=2_147_483_647)
    test_size: float = Field(default=0.2, gt=0.05, lt=0.5)
    parameters: dict[str, int | float | str | bool] = Field(default_factory=dict)


class ExperimentOut(BaseModel):
    id: str
    project_id: str
    dataset_id: str
    name: str
    description: str
    config: dict
    created_at: str
    run_count: int
    latest_run: dict | None


class ResearchNoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    body: str = Field(min_length=1, max_length=20000)


class ResearchNoteUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    body: str | None = Field(default=None, min_length=1, max_length=20000)

    @model_validator(mode="after")
    def reject_explicit_nulls(self):
        if any(getattr(self, field) is None for field in self.model_fields_set):
            raise ValueError("Updated note fields cannot be null.")
        return self
