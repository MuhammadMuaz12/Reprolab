"use client";

import {
  Activity,
  Archive,
  ArrowDownToLine,
  ArrowRight,
  Beaker,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Database,
  FileCheck2,
  FlaskConical,
  FolderKanban,
  FlaskRound,
  Hash,
  LayoutDashboard,
  Menu,
  Moon,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  Table2,
  Upload,
  X,
} from "lucide-react";
import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

type Project = {
  id: string;
  title: string;
  description: string;
  research_question: string;
  research_field: string;
  author: string;
  notes: string;
  status: "active" | "archived";
  created_at: string;
  updated_at: string;
  dataset_count: number;
  experiment_count: number;
};

type Dataset = {
  id: string;
  project_id: string;
  file_name: string;
  size_bytes: number;
  sha256: string;
  row_count: number;
  column_count: number;
  columns: { name: string; dtype: string }[];
  missing_values: Record<string, number>;
  source: string;
  license: string;
  created_at: string;
  preview?: Record<string, unknown>[];
  numeric_summary?: Record<string, Record<string, number>>;
};

type Run = {
  id: string;
  status: string;
  dataset_sha256: string;
  config_sha256: string;
  environment: Record<string, string>;
  metrics: Record<string, number>;
  artifacts: {
    confusion_matrix?: { labels: string[]; values: number[][] };
    classification_report?: Record<string, Record<string, number>>;
    train_rows?: number;
    test_rows?: number;
    warnings?: string[];
  };
  error_message: string;
  started_at: string;
  completed_at: string;
};

type Experiment = {
  id: string;
  project_id: string;
  dataset_id: string;
  name: string;
  description: string;
  config: Record<string, unknown>;
  created_at: string;
  run_count: number;
  latest_run: Run | null;
};

type Dashboard = {
  project_count: number;
  dataset_count: number;
  experiment_count: number;
  completed_run_count: number;
  attention_count: number;
  projects: Project[];
  activity: { type: string; experiment_name: string; status: string; completed_at: string }[];
};

type Verification = {
  status: string;
  summary: string;
  checks: { name: string; passed: boolean; evidence: unknown }[];
  comparison: {
    reference: Run;
    reproduced: Run;
    differences: Record<string, { absolute: number | null; relative: number | null }>;
    configurations_match: boolean;
    datasets_match: boolean;
    environments_match: boolean;
  } | null;
};

type DatasetComparison = {
  same_content: boolean;
  first: Dataset;
  second: Dataset;
  added_columns: string[];
  removed_columns: string[];
  row_count_difference: number;
};

type Section = "Overview" | "Projects" | "Datasets" | "Experiments" | "Reports";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, init);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      message = typeof body.detail === "string" ? body.detail : message;
    } catch {
      // Keep the HTTP status as the actionable fallback for non-JSON errors.
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

function dateLabel(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function bytesLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function prettyMetric(metric: string) {
  return metric.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-mark${small ? " brand-mark-small" : ""}`} aria-hidden="true">
      <FlaskConical size={small ? 17 : 19} strokeWidth={2.2} />
      <span className="brand-mark-check"><Check size={9} strokeWidth={3} /></span>
    </span>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <div>
            <h2 id="modal-title">{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

export default function Home() {
  const [section, setSection] = useState<Section>("Overview");
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningId, setRunningId] = useState("");
  const [projectDialog, setProjectDialog] = useState(false);
  const [projectToEdit, setProjectToEdit] = useState<Project | null>(null);
  const [datasetDialog, setDatasetDialog] = useState(false);
  const [experimentDialog, setExperimentDialog] = useState(false);
  const [datasetToInspect, setDatasetToInspect] = useState<Dataset | null>(null);
  const [datasetComparison, setDatasetComparison] = useState<DatasetComparison | null>(null);
  const [verification, setVerification] = useState<Record<string, Verification>>({});
  const [dark, setDark] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;

  const loadOverview = useCallback(async () => {
    const [overview, projectList] = await Promise.all([
      request<Dashboard>("/api/dashboard"),
      request<Project[]>(`/api/projects?search=${encodeURIComponent(search)}&status=${statusFilter}`),
    ]);
    setDashboard(overview);
    setProjects(projectList);
    if (projectList.length && !projectList.some((project) => project.id === selectedProjectId)) {
      setSelectedProjectId(projectList[0].id);
    } else if (!projectList.length) {
      setSelectedProjectId("");
      setDatasets([]);
      setExperiments([]);
    }
  }, [search, selectedProjectId, statusFilter]);

  const loadWorkspace = useCallback(async (projectId: string) => {
    if (!projectId) {
      setDatasets([]);
      setExperiments([]);
      return;
    }
    const [datasetList, experimentList] = await Promise.all([
      request<Dataset[]>(`/api/projects/${projectId}/datasets`),
      request<Experiment[]>(`/api/projects/${projectId}/experiments`),
    ]);
    setDatasets(datasetList);
    setExperiments(experimentList);
  }, []);

  const refresh = useCallback(async () => {
    await loadOverview();
    await loadWorkspace(selectedProjectId);
  }, [loadOverview, loadWorkspace, selectedProjectId]);

  useEffect(() => {
    let active = true;
    Promise.all([
      request<Dashboard>("/api/dashboard"),
      request<Project[]>(`/api/projects?search=${encodeURIComponent(search)}&status=${statusFilter}`),
    ])
      .then(([overview, projectList]) => {
        if (!active) return;
        setDashboard(overview);
        setProjects(projectList);
        if (!selectedProjectId && projectList.length) setSelectedProjectId(projectList[0].id);
        setError("");
        setBackendUnavailable(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof TypeError) {
          setBackendUnavailable(true);
          setError("");
        } else {
          setError(cause instanceof Error ? cause.message : "Could not connect to the ReproLab API.");
        }
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [search, selectedProjectId, statusFilter]);

  useEffect(() => {
    let active = true;
    if (!selectedProjectId) {
      return;
    }
    Promise.all([
      request<Dataset[]>(`/api/projects/${selectedProjectId}/datasets`),
      request<Experiment[]>(`/api/projects/${selectedProjectId}/experiments`),
    ])
      .then(([datasetList, experimentList]) => {
        if (!active) return;
        setDatasets(datasetList);
        setExperiments(experimentList);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load this project workspace.");
      });
    return () => { active = false; };
  }, [selectedProjectId]);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  const visibleExperiments = useMemo(() => experiments.filter((experiment) =>
    `${experiment.name} ${experiment.description}`.toLowerCase().includes(search.toLowerCase())
  ), [experiments, search]);

  async function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const existing = projectToEdit;
    try {
      const updated = await request<Project>(
        existing ? `/api/projects/${existing.id}` : "/api/projects",
        {
          method: existing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(values),
        },
      );
      setSelectedProjectId(updated.id);
      setProjectDialog(false);
      setProjectToEdit(null);
      setNotice(existing ? "Research project updated." : "Research project created.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this research project.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteProject(project: Project) {
    if (!window.confirm(`Delete “${project.title}” and its managed datasets and experiments? This cannot be undone.`)) return;
    setError("");
    try {
      await request(`/api/projects/${project.id}?confirm=true`, { method: "DELETE" });
      setSelectedProjectId("");
      setNotice("Research project deleted.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the research project.");
    }
  }

  async function archiveProject(project: Project) {
    setError("");
    try {
      await request(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: project.status === "archived" ? "active" : "archived" }),
      });
      setNotice(project.status === "archived" ? "Project restored to active." : "Project archived.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the project status.");
    }
  }

  async function submitDataset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProject) return;
    const values = new FormData(event.currentTarget);
    const file = values.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("Choose a CSV file to import.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await request(`/api/projects/${selectedProject.id}/datasets`, { method: "POST", body: values });
      setDatasetDialog(false);
      setNotice("Dataset imported. The original file is retained unchanged.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not import this dataset.");
    } finally {
      setSaving(false);
    }
  }

  async function inspectDataset(dataset: Dataset) {
    setError("");
    try {
      setDatasetToInspect(await request<Dataset>(`/api/datasets/${dataset.id}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not inspect this dataset.");
    }
  }

  async function compareDataset(dataset: Dataset) {
    const other = datasets.find((item) => item.id !== dataset.id);
    if (!other) return;
    setError("");
    try {
      setDatasetComparison(await request<DatasetComparison>(`/api/datasets/${dataset.id}/compare/${other.id}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not compare these datasets.");
    }
  }

  async function submitExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProject) return;
    const values = new FormData(event.currentTarget);
    const payload = {
      name: values.get("name"),
      description: values.get("description"),
      dataset_id: values.get("dataset_id"),
      target_column: values.get("target_column"),
      text_column: values.get("text_column") || null,
      algorithm: values.get("algorithm"),
      random_seed: Number(values.get("random_seed")),
      test_size: Number(values.get("test_size")),
      parameters: {
        C: Number(values.get("C")),
        max_iter: Number(values.get("max_iter")),
      },
    };
    setSaving(true);
    setError("");
    try {
      await request(`/api/projects/${selectedProject.id}/experiments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setExperimentDialog(false);
      setNotice("Experiment configuration saved. No model has run yet.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this experiment configuration.");
    } finally {
      setSaving(false);
    }
  }

  async function runExperiment(experiment: Experiment, reproduce = false) {
    setRunningId(experiment.id);
    setError("");
    try {
      await request<Run>(`/api/experiments/${experiment.id}/${reproduce ? "reproduce" : "run"}`, { method: "POST" });
      setNotice(reproduce ? "Reproduction run completed and saved." : "Experiment run completed and saved.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Experiment run failed.");
      await refresh();
    } finally {
      setRunningId("");
    }
  }

  async function verifyExperiment(experiment: Experiment) {
    setError("");
    try {
      const result = await request<Verification>(`/api/experiments/${experiment.id}/verify`, { method: "POST" });
      setVerification((current) => ({ ...current, [experiment.id]: result }));
      setNotice(`Verification completed: ${result.status.replaceAll("_", " ")}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify this experiment.");
    }
  }

  async function downloadReport(experiment: Experiment, format: "json" | "pdf" | "csv") {
    setError("");
    try {
      const response = await fetch(`${API}/api/experiments/${experiment.id}/report?format=${format}`);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail ?? `Report export failed (${response.status}).`);
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      const baseName = experiment.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      anchor.download = format === "csv" ? `${baseName}-metrics.csv` : `${baseName}-report.${format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      setNotice(`${format.toUpperCase()} report downloaded.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not download the report.");
    }
  }

  const navigation: { name: Section; icon: ReactNode }[] = [
    { name: "Overview", icon: <LayoutDashboard size={17} /> },
    { name: "Projects", icon: <FolderKanban size={17} /> },
    { name: "Datasets", icon: <Database size={17} /> },
    { name: "Experiments", icon: <Beaker size={17} /> },
    { name: "Reports", icon: <FileCheck2 size={17} /> },
  ];

  function navigate(next: Section) {
    setSection(next);
    setMobileNav(false);
    setSearch("");
  }

  return (
    <div className="app-shell">
      {mobileNav && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <aside className={`sidebar${mobileNav ? " sidebar-open" : ""}`}>
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); navigate("Overview"); }}>
          <BrandMark />
          <span><strong>ReproLab</strong><small>Research workspace</small></span>
        </a>
        <div className="workspace-switch">
          <span className="workspace-symbol">R</span>
          <span><strong>Local workspace</strong><small>Private on this device</small></span>
          <ChevronDown size={15} />
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button key={item.name} className={section === item.name ? "nav-item active" : "nav-item"} onClick={() => navigate(item.name)}>
              {item.icon}<span>{item.name}</span>
              {item.name === "Projects" && projects.length > 0 && <span className="nav-count">{projects.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-card">
            <span className="privacy-icon"><ShieldCheck size={16} /></span>
            <span><strong>Your data stays local</strong><small>Files remain on this computer.</small></span>
          </div>
          <button className="nav-item docs-button" onClick={() => window.open("/docs/USER_GUIDE.md", "_blank", "noopener,noreferrer")}>
            <BookOpen size={17} /><span>Quick guide</span><ArrowRight size={14} className="docs-arrow" />
          </button>
          <div className="sidebar-user">
            <span className="avatar">RL</span>
            <span><strong>Local researcher</strong><small>No account required</small></span>
            <button className="icon-button quiet" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => setDark(!dark)}>
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></button>
          <div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{section}</strong></div>
          <div className="topbar-right">
            <span className="local-indicator"><span className="online-dot" />Local only</span>
            <button className="icon-button top-theme" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => setDark(!dark)}>
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <span className="avatar top-avatar">RL</span>
          </div>
        </header>

        <div className="page-content">
          {backendUnavailable && <div className="notice error-notice" role="alert"><CircleAlert size={17} /><span>Backend not connected. ReproLab runs locally, see the <a href="/docs/INSTALLATION.md" target="_blank" rel="noreferrer">installation guide</a>.</span></div>}
          {error && <div className="notice error-notice" role="alert"><CircleAlert size={17} /><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
          {notice && <div className="notice success-notice" role="status"><CheckCircle2 size={17} /><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}><X size={15} /></button></div>}

          {section === "Overview" && (
            <>
              <div className="page-heading heading-with-action">
                <div><p className="eyebrow">YOUR RESEARCH, IN ONE PLACE</p><h1>Good research is <span>reproducible.</span></h1><p className="page-description">Organize your work, run experiments locally, and keep every result tied to its evidence.</p></div>
                <button className="button button-primary" onClick={() => { setProjectToEdit(null); setProjectDialog(true); }}><Plus size={17} />New research project</button>
              </div>
              {loading ? <div className="loading-state"><span className="spinner" />Loading your local workspace…</div> : (
                <>
                  <section className="stat-grid" aria-label="Workspace statistics">
                    <StatCard label="Research projects" value={dashboard?.project_count ?? 0} icon={<FolderKanban size={18} />} tone="teal" foot="Across your workspace" />
                    <StatCard label="Datasets" value={dashboard?.dataset_count ?? 0} icon={<Database size={18} />} tone="blue" foot="Original files preserved" />
                    <StatCard label="Experiments" value={dashboard?.experiment_count ?? 0} icon={<FlaskConical size={18} />} tone="violet" foot="Configurations recorded" />
                    <StatCard label="Completed runs" value={dashboard?.completed_run_count ?? 0} icon={<CheckCircle2 size={18} />} tone="amber" foot="Actual local executions" />
                    <StatCard label="Projects needing attention" value={dashboard?.attention_count ?? 0} icon={<CircleAlert size={18} />} tone="rose" foot="Active · no question recorded" />
                  </section>
                  <div className="dashboard-grid">
                    <section className="panel projects-panel">
                      <div className="panel-heading"><div><h2>Recent projects</h2><p>Your latest research workspaces</p></div><button className="text-button" onClick={() => navigate("Projects")}>All projects <ArrowRight size={14} /></button></div>
                      {dashboard?.projects.length ? (
                        <div className="project-list">
                          {dashboard.projects.slice(0, 4).map((project) => <ProjectRow key={project.id} project={project} onSelect={() => { setSelectedProjectId(project.id); navigate("Projects"); }} />)}
                        </div>
                      ) : (
                        <EmptyState icon={<FolderKanban size={22} />} title="Start your research workspace" text="Create a project to define your question, keep datasets organized, and record experiments." action={<button className="button button-primary button-small" onClick={() => setProjectDialog(true)}><Plus size={15} />Create a project</button>} />
                      )}
                    </section>
                    <section className="panel activity-panel">
                      <div className="panel-heading"><div><h2>Recent activity</h2><p>Recorded experiment runs</p></div><Activity size={17} className="panel-heading-icon" /></div>
                      {dashboard?.activity.length ? <div className="activity-list">{dashboard.activity.map((item, index) => (
                        <div className="activity-row" key={`${item.completed_at}-${index}`}>
                          <span className="activity-dot"><Check size={12} /></span>
                          <div><strong>{item.experiment_name}</strong><p>Experiment run completed</p></div>
                          <time>{dateLabel(item.completed_at)}</time>
                        </div>
                      ))}</div> : <div className="activity-empty"><span><Activity size={18} /></span><strong>No runs recorded yet</strong><p>Your completed experiment runs will appear here.</p></div>}
                    </section>
                  </div>
                  <section className="workflow-strip">
                    <div className="workflow-copy"><span className="workflow-icon"><FileCheck2 size={18} /></span><div><strong>A transparent path from data to evidence</strong><p>Each run records its dataset fingerprint, configuration, environment, and measured results.</p></div></div>
                    <button className="text-button" onClick={() => navigate("Experiments")}>Explore experiments <ArrowRight size={14} /></button>
                  </section>
                </>
              )}
            </>
          )}

          {section === "Projects" && (
            <>
              <div className="page-heading heading-with-action">
                <div><p className="eyebrow">RESEARCH WORKSPACES</p><h1>Projects</h1><p className="page-description">Keep the question, source data, and computational evidence together.</p></div>
                <button className="button button-primary" onClick={() => { setProjectToEdit(null); setProjectDialog(true); }}><Plus size={17} />New project</button>
              </div>
              <div className="toolbar">
                <label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search projects" aria-label="Search projects" /></label>
                <select className="filter-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter project status">
                  <option value="all">All statuses</option><option value="active">Active</option><option value="archived">Archived</option>
                </select>
              </div>
              {projects.length ? <div className="project-cards">{projects.map((project) => (
                <article className={`project-card${selectedProjectId === project.id ? " selected" : ""}`} key={project.id}>
                  <div className="project-card-top"><span className="project-glyph"><FlaskRound size={18} /></span><span className={`status-pill ${project.status}`}>{project.status}</span><div className="project-menu">
                    <button className="icon-button quiet" aria-label={`Edit ${project.title}`} onClick={() => { setProjectToEdit(project); setProjectDialog(true); }}><Settings2 size={16} /></button>
                    <button className="icon-button quiet" aria-label={`${project.status === "archived" ? "Restore" : "Archive"} ${project.title}`} onClick={() => archiveProject(project)}><Archive size={16} /></button>
                    <button className="icon-button quiet danger-icon" aria-label={`Delete ${project.title}`} onClick={() => deleteProject(project)}><X size={16} /></button>
                  </div></div>
                  <button className="project-card-main" onClick={() => setSelectedProjectId(project.id)}>
                    <span className="field-label">{project.research_field || "Research project"}</span><h2>{project.title}</h2>
                    <p className="project-card-description">{project.description || project.research_question || "Add a description or research question to frame this work."}</p>
                    {project.research_question && <p className="question-line"><span>Question</span>{project.research_question}</p>}
                  </button>
                  <div className="project-card-footer"><span><Database size={14} />{project.dataset_count} datasets</span><span><FlaskConical size={14} />{project.experiment_count} experiments</span><span className="updated-label">Updated {dateLabel(project.updated_at)}</span></div>
                  <div className="project-card-actions"><button className="text-button" onClick={() => setSelectedProjectId(project.id)}>Open workspace <ArrowRight size={14} /></button></div>
                  {selectedProjectId === project.id && <ProjectWorkspace project={project} datasets={datasets} experiments={experiments} section={section} setSection={navigate} onImport={() => setDatasetDialog(true)} onCreateExperiment={() => setExperimentDialog(true)} onInspect={inspectDataset} onRun={runExperiment} onVerify={verifyExperiment} verification={verification} runningId={runningId} onReport={downloadReport} />}
                </article>
              ))}</div> : <EmptyState icon={<FolderKanban size={22} />} title={search ? "No matching projects" : "No projects yet"} text={search ? "Try a different search or status filter." : "Create your first research project to get started."} action={!search && <button className="button button-primary button-small" onClick={() => setProjectDialog(true)}><Plus size={15} />Create project</button>} />}
            </>
          )}

          {section === "Datasets" && (
            <>
              <div className="page-heading heading-with-action"><div><p className="eyebrow">DATA PROVENANCE</p><h1>Datasets</h1><p className="page-description">Inspect local CSV files, review missing values, and verify exact file fingerprints.</p></div>
                <div className="heading-actions"><select className="filter-select" value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)} aria-label="Choose a project">{projects.map((project) => <option value={project.id} key={project.id}>{project.title}</option>)}</select><button className="button button-primary" onClick={() => selectedProject && setDatasetDialog(true)} disabled={!selectedProject}><Upload size={16} />Import CSV</button></div>
              </div>
              {!selectedProject ? <EmptyState icon={<Database size={22} />} title="Choose a research project" text="Create a project before importing a dataset." action={<button className="button button-primary button-small" onClick={() => setProjectDialog(true)}><Plus size={15} />Create project</button>} /> :
                datasets.length ? <div className="dataset-table-wrap"><table className="data-table"><thead><tr><th>Dataset</th><th>Dimensions</th><th>File size</th><th>Fingerprint</th><th>Imported</th><th /></tr></thead><tbody>{datasets.map((dataset) => <tr key={dataset.id}>
                  <td><span className="table-main"><span className="file-icon"><Table2 size={16} /></span><span><strong>{dataset.file_name}</strong><small>{dataset.source || "Source not recorded"}</small></span></span></td>
                  <td>{dataset.row_count.toLocaleString()} × {dataset.column_count}</td><td>{bytesLabel(dataset.size_bytes)}</td><td><code className="hash-code">{dataset.sha256.slice(0, 12)}…</code></td><td>{dateLabel(dataset.created_at)}</td><td><div className="table-actions"><button className="button button-quiet button-small" onClick={() => inspectDataset(dataset)}>Inspect <ArrowRight size={14} /></button>{datasets.length > 1 && <button className="button button-quiet button-small" onClick={() => compareDataset(dataset)}>Compare</button>}</div></td>
                </tr>)}</tbody></table></div> : <EmptyState icon={<Database size={22} />} title="No datasets in this project" text="Import a CSV. ReproLab fingerprints the original and never overwrites it." action={<button className="button button-primary button-small" onClick={() => setDatasetDialog(true)}><Upload size={15} />Import a dataset</button>} />}
              {datasets.length > 0 && <div className="info-callout"><ShieldCheck size={17} /><span>Original files are preserved as imported. ReproLab stores a managed copy and uses SHA-256 to detect changes before execution.</span></div>}
              {datasetComparison && <section className="dataset-comparison"><div><strong>Dataset comparison</strong><span>{datasetComparison.first.file_name} → {datasetComparison.second.file_name}</span></div><span className={datasetComparison.same_content ? "comparison-match" : "comparison-different"}>{datasetComparison.same_content ? "Exact SHA-256 match" : "Different file content"}</span><div className="comparison-facts"><span>Rows: {datasetComparison.first.row_count.toLocaleString()} → {datasetComparison.second.row_count.toLocaleString()} ({datasetComparison.row_count_difference >= 0 ? "+" : ""}{datasetComparison.row_count_difference})</span><span>Added columns: {datasetComparison.added_columns.join(", ") || "None"}</span><span>Removed columns: {datasetComparison.removed_columns.join(", ") || "None"}</span></div><button className="icon-button quiet" aria-label="Dismiss dataset comparison" onClick={() => setDatasetComparison(null)}><X size={15} /></button></section>}
            </>
          )}

          {section === "Experiments" && (
            <>
              <div className="page-heading heading-with-action"><div><p className="eyebrow">CONTROLLED LOCAL EXECUTION</p><h1>Experiments</h1><p className="page-description">Configure a supported classifier, run it locally, then rerun the same recorded setup.</p></div>
                <div className="heading-actions"><select className="filter-select" value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)} aria-label="Choose a project">{projects.map((project) => <option value={project.id} key={project.id}>{project.title}</option>)}</select><button className="button button-primary" onClick={() => setExperimentDialog(true)} disabled={!selectedProject || !datasets.length}><Plus size={16} />New experiment</button></div>
              </div>
              {!selectedProject ? <EmptyState icon={<FlaskConical size={22} />} title="Choose a research project" text="Create a project, import a dataset, and configure your first experiment." action={<button className="button button-primary button-small" onClick={() => setProjectDialog(true)}><Plus size={15} />Create project</button>} /> :
                !datasets.length ? <EmptyState icon={<Database size={22} />} title="Import a dataset first" text="Experiments use a project dataset and save its exact fingerprint with each run." action={<button className="button button-primary button-small" onClick={() => setDatasetDialog(true)}><Upload size={15} />Import CSV</button>} /> :
                  visibleExperiments.length ? <div className="experiment-list">{visibleExperiments.map((experiment) => <ExperimentCard key={experiment.id} experiment={experiment} dataset={datasets.find((item) => item.id === experiment.dataset_id)} running={runningId === experiment.id} verification={verification[experiment.id]} onRun={() => runExperiment(experiment)} onReproduce={() => runExperiment(experiment, true)} onVerify={() => verifyExperiment(experiment)} onReport={downloadReport} />)}</div> :
                    <EmptyState icon={<FlaskConical size={22} />} title="No experiment configurations" text="Choose a target column and supported classifier to save your first experiment." action={<button className="button button-primary button-small" onClick={() => setExperimentDialog(true)}><Plus size={15} />Configure experiment</button>} />}
            </>
          )}

          {section === "Reports" && (
            <>
              <div className="page-heading"><p className="eyebrow">EVIDENCE, NOT CLAIMS</p><h1>Reports</h1><p className="page-description">Export reports directly from the project and experiment records saved on this device.</p></div>
              {!experiments.length ? <EmptyState icon={<FileCheck2 size={22} />} title="Reports appear after experiments are configured" text="Run an experiment to include measured metrics, recorded environment details, and reproducibility evidence." action={<button className="button button-secondary button-small" onClick={() => navigate("Experiments")}>View experiments <ArrowRight size={15} /></button>} /> :
                <div className="report-list">{experiments.map((experiment) => <div className="report-row" key={experiment.id}><span className="report-icon"><FileCheck2 size={19} /></span><span className="report-main"><strong>{experiment.name}</strong><small>{selectedProject?.title} · {experiment.run_count} saved {experiment.run_count === 1 ? "run" : "runs"}</small></span><span className={experiment.latest_run ? `status-pill ${experiment.latest_run.status}` : "status-pill draft"}>{experiment.latest_run?.status ?? "not run"}</span><div className="report-actions"><button className="button button-quiet button-small" onClick={() => downloadReport(experiment, "json")}><ArrowDownToLine size={14} />JSON</button><button className="button button-quiet button-small" onClick={() => downloadReport(experiment, "csv")}><ArrowDownToLine size={14} />CSV</button><button className="button button-quiet button-small" onClick={() => downloadReport(experiment, "pdf")}><ArrowDownToLine size={14} />PDF</button></div></div>)}</div>
              }
              <div className="info-callout report-note"><FileCheck2 size={17} /><span>Reports label missing details as unrecorded and include the actual dataset hash, configuration, environment and run metrics. A successful rerun alone is not scientific validation.</span></div>
              <section className="template-panel"><div className="panel-heading"><div><h2>Research documentation templates</h2><p>Download editable Markdown starters; fill in only what your study can support.</p></div><BookOpen size={17} className="panel-heading-icon" /></div><div className="template-grid">{[
                ["Project README", "project-readme-template.md", "Project purpose, research question, and workflow"],
                ["Dataset documentation", "dataset-documentation-template.md", "Source, license, dimensions, and limitations"],
                ["Experimental methodology", "methodology-template.md", "Preprocessing, model, split, and metrics"],
                ["Environment record", "environment-template.md", "Python, packages, and execution context"],
                ["Reproducibility checklist", "reproducibility-checklist-template.md", "Evidence and outstanding gaps"],
                ["Results and limitations", "results-interpretation-template.md", "Describe observed results without overclaiming"],
              ].map(([title, file, description]) => <a className="template-card" href={`/docs/templates/${file}`} download key={file}><span className="template-file-icon"><BookOpen size={16} /></span><span><strong>{title}</strong><small>{description}</small></span><ArrowDownToLine size={15} className="template-download" /></a>)}</div></section>
            </>
          )}

          <footer className="page-footer"><span><BrandMark small /> ReproLab <span className="footer-separator">·</span> Local-first research reproducibility</span><span>Research data stays on this device</span></footer>
        </div>
      </main>

      {projectDialog && <Modal title={projectToEdit ? "Edit research project" : "Create a research project"} subtitle="Capture the research context alongside your computational work." onClose={() => { setProjectDialog(false); setProjectToEdit(null); }}>
        <form className="form-stack" onSubmit={submitProject}>
          <Field label="Project title" required><input name="title" defaultValue={projectToEdit?.title ?? ""} placeholder="e.g. Benchmarking text classifiers" required maxLength={160} /></Field>
          <Field label="Research question"><textarea name="research_question" defaultValue={projectToEdit?.research_question ?? ""} placeholder="What are you investigating?" rows={2} /></Field>
          <Field label="Description"><textarea name="description" defaultValue={projectToEdit?.description ?? ""} placeholder="A short overview of this work" rows={2} /></Field>
          <div className="form-grid"><Field label="Research field"><input name="research_field" defaultValue={projectToEdit?.research_field ?? ""} placeholder="e.g. Natural language processing" /></Field><Field label="Author"><input name="author" defaultValue={projectToEdit?.author ?? ""} placeholder="Name (optional)" /></Field></div>
          <Field label="Research notes"><textarea name="notes" defaultValue={projectToEdit?.notes ?? ""} placeholder="Methods, context, or decisions to remember" rows={2} /></Field>
          <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => { setProjectDialog(false); setProjectToEdit(null); }}>Cancel</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? "Saving…" : projectToEdit ? "Save changes" : "Create project"}</button></div>
        </form>
      </Modal>}

      {datasetDialog && selectedProject && <Modal title="Import a dataset" subtitle={`Add an original CSV to ${selectedProject.title}. Files are stored locally.`} onClose={() => setDatasetDialog(false)}>
        <form className="form-stack" onSubmit={submitDataset}>
          <Field label="CSV file" required><label className="upload-zone"><Upload size={21} /><strong>Choose a CSV file</strong><span>UTF-8 CSV · up to 20 MB · original is kept unchanged</span><input name="file" type="file" accept=".csv,text/csv" required /></label></Field>
          <Field label="Source"><input name="source" placeholder="Where was this dataset obtained?" maxLength={2000} /></Field>
          <Field label="License"><input name="license" placeholder="License or usage terms (optional)" maxLength={160} /></Field>
          <p className="form-hint"><Hash size={14} />The exact file bytes are SHA-256 fingerprinted. Imports with invalid or oversized tables are rejected.</p>
          <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setDatasetDialog(false)}>Cancel</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? "Importing…" : "Import dataset"}</button></div>
        </form>
      </Modal>}

      {experimentDialog && selectedProject && <ExperimentForm datasets={datasets} saving={saving} onClose={() => setExperimentDialog(false)} onSubmit={submitExperiment} />}

      {datasetToInspect && <Modal title={datasetToInspect.file_name} subtitle={`${datasetToInspect.row_count.toLocaleString()} rows · ${datasetToInspect.column_count} columns · imported ${dateLabel(datasetToInspect.created_at)}`} onClose={() => setDatasetToInspect(null)}>
        <div className="dataset-inspector">
          <div className="fingerprint-block"><span><Hash size={15} />SHA-256 fingerprint</span><code>{datasetToInspect.sha256}</code></div>
          <div className="inspector-meta"><span><strong>File size</strong>{bytesLabel(datasetToInspect.size_bytes)}</span><span><strong>Source</strong>{datasetToInspect.source || "Not recorded"}</span><span><strong>License</strong>{datasetToInspect.license || "Not recorded"}</span></div>
          <h3>Columns and missing values</h3><div className="column-chips">{datasetToInspect.columns.map((column) => <span className="column-chip" key={column.name}><strong>{column.name}</strong><small>{column.dtype} · {datasetToInspect.missing_values[column.name] ?? 0} missing</small></span>)}</div>
          <h3>Preview <span className="subtle-count">First {datasetToInspect.preview?.length ?? 0} rows</span></h3>
          {datasetToInspect.preview?.length ? <div className="preview-table-wrap"><table className="data-table preview-table"><thead><tr>{datasetToInspect.columns.map((column) => <th key={column.name}>{column.name}</th>)}</tr></thead><tbody>{datasetToInspect.preview.map((row, index) => <tr key={index}>{datasetToInspect.columns.map((column) => <td key={column.name}>{String(row[column.name] ?? "—")}</td>)}</tr>)}</tbody></table></div> : <p className="muted-copy">No preview rows are available.</p>}
          {datasetToInspect.numeric_summary && Object.keys(datasetToInspect.numeric_summary).length > 0 && <><h3>Numeric summary</h3><div className="preview-table-wrap"><table className="data-table preview-table"><thead><tr><th>Statistic</th>{Object.keys(datasetToInspect.numeric_summary).map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{["mean", "std", "min", "max"].map((stat) => <tr key={stat}><td>{stat}</td>{Object.entries(datasetToInspect.numeric_summary!).map(([column, values]) => <td key={column}>{values[stat]?.toPrecision(4) ?? "—"}</td>)}</tr>)}</tbody></table></div></>}
        </div>
      </Modal>}
    </div>
  );
}

function StatCard({ label, value, icon, tone, foot }: { label: string; value: number; icon: ReactNode; tone: string; foot: string }) {
  return <article className="stat-card"><div className="stat-top"><span className={`stat-icon ${tone}`}>{icon}</span><span className="stat-period">All time</span></div><strong className="stat-value">{value.toLocaleString()}</strong><span className="stat-label">{label}</span><span className="stat-foot">{foot}</span></article>;
}

function ProjectRow({ project, onSelect }: { project: Project; onSelect: () => void }) {
  return <button className="project-row" onClick={onSelect}><span className="project-row-icon"><FlaskConical size={17} /></span><span className="project-row-main"><strong>{project.title}</strong><small>{project.research_field || project.research_question || "Research project"}</small></span><span className={`status-dot ${project.status}`} /><span className="project-row-date">{dateLabel(project.updated_at)}</span><ArrowRight size={15} className="row-arrow" /></button>;
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return <label className="form-field"><span>{label}{required && <i> *</i>}</span>{children}</label>;
}

function ExperimentForm({ datasets, saving, onClose, onSubmit }: { datasets: Dataset[]; saving: boolean; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [datasetId, setDatasetId] = useState(datasets[0]?.id ?? "");
  const dataset = datasets.find((item) => item.id === datasetId);
  const [algorithm, setAlgorithm] = useState("logistic_regression");
  return <Modal title="Configure an experiment" subtitle="Select an implemented classification template and record its parameters." onClose={onClose}>
    <form className="form-stack" onSubmit={onSubmit}>
      <Field label="Experiment name" required><input name="name" placeholder="e.g. Logistic regression baseline" required maxLength={160} /></Field>
      <Field label="Description"><textarea name="description" placeholder="Purpose, hypothesis, or methodology notes" rows={2} /></Field>
      <Field label="Dataset" required><select name="dataset_id" value={datasetId} onChange={(event) => setDatasetId(event.target.value)} required>{datasets.map((item) => <option key={item.id} value={item.id}>{item.file_name} ({item.row_count.toLocaleString()} rows)</option>)}</select></Field>
      <div className="form-grid"><Field label="Target column" required><select name="target_column" required>{dataset?.columns.map((column) => <option key={column.name} value={column.name}>{column.name} · {column.dtype}</option>)}</select></Field><Field label="Algorithm" required><select name="algorithm" value={algorithm} onChange={(event) => setAlgorithm(event.target.value)}><option value="logistic_regression">Logistic regression</option><option value="linear_svc">Linear SVC</option></select></Field></div>
      <Field label="Text feature (optional)"><select name="text_column" defaultValue=""><option value="">Use all non-target columns</option>{dataset?.columns.map((column) => <option key={column.name} value={column.name}>{column.name} · TF-IDF</option>)}</select></Field>
      <div className="form-grid triple-grid"><Field label="Random seed"><input name="random_seed" type="number" defaultValue={42} min={0} max={2147483647} /></Field><Field label="Test size"><input name="test_size" type="number" defaultValue={0.2} min={0.06} max={0.49} step={0.01} /></Field><Field label="C parameter"><input name="C" type="number" defaultValue={1} min={0.0001} max={10000} step="any" /></Field></div>
      <Field label="Maximum iterations"><input name="max_iter" type="number" defaultValue={algorithm === "logistic_regression" ? 1000 : 2000} min={50} max={10000} /></Field>
      <div className="info-callout compact-callout"><Settings2 size={16} /><span>Numeric/categorical imputation and feature transforms are recorded automatically. Execution is limited to 30 seconds; user code is never run.</span></div>
      <div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? "Saving…" : "Save configuration"}</button></div>
    </form>
  </Modal>;
}

function ProjectWorkspace({
  project, datasets, experiments, section, setSection, onImport, onCreateExperiment, onInspect, onRun, onVerify, verification, runningId, onReport,
}: {
  project: Project;
  datasets: Dataset[];
  experiments: Experiment[];
  section: Section;
  setSection: (section: Section) => void;
  onImport: () => void;
  onCreateExperiment: () => void;
  onInspect: (dataset: Dataset) => void;
  onRun: (experiment: Experiment, reproduce?: boolean) => void;
  onVerify: (experiment: Experiment) => void;
  verification: Record<string, Verification>;
  runningId: string;
  onReport: (experiment: Experiment, format: "json" | "pdf" | "csv") => void;
}) {
  return <section className="project-workspace">
    <div className="workspace-head"><div><span className="eyebrow">PROJECT WORKSPACE</span><h3>{project.title}</h3><p>{project.research_question || "No research question recorded."}</p></div><span className="workspace-counts">{datasets.length} datasets <span>·</span> {experiments.length} experiments</span></div>
    <div className="workspace-tabs"><button className={section === "Datasets" ? "workspace-tab active" : "workspace-tab"} onClick={() => setSection("Datasets")}><Database size={15} />Datasets</button><button className={section === "Experiments" ? "workspace-tab active" : "workspace-tab"} onClick={() => setSection("Experiments")}><FlaskConical size={15} />Experiments</button></div>
    {section === "Datasets" ? <div className="workspace-content">
      {datasets.length ? datasets.slice(0, 3).map((dataset) => <button className="mini-record" key={dataset.id} onClick={() => onInspect(dataset)}><Table2 size={16} /><span><strong>{dataset.file_name}</strong><small>{dataset.row_count.toLocaleString()} rows · SHA {dataset.sha256.slice(0, 8)}…</small></span><ArrowRight size={14} /></button>) : <div className="inline-empty">No dataset has been imported into this project.</div>}
      <button className="text-button workspace-action" onClick={onImport}><Plus size={14} />Import CSV</button>
    </div> : <div className="workspace-content">
      {experiments.length ? experiments.slice(0, 3).map((experiment) => <div className="mini-record experiment-mini" key={experiment.id}><FlaskConical size={16} /><span><strong>{experiment.name}</strong><small>{experiment.latest_run ? `${experiment.latest_run.status} · ${experiment.run_count} runs` : "Configured · not yet run"}</small></span><button className="button button-quiet button-small" disabled={runningId === experiment.id} onClick={() => onRun(experiment)}><Play size={13} />Run</button></div>) : <div className="inline-empty">No experiment has been configured yet.</div>}
      <button className="text-button workspace-action" onClick={onCreateExperiment}><Plus size={14} />New experiment</button>
      {experiments.slice(0, 2).map((experiment) => verification[experiment.id] && <button className="workspace-verify" key={experiment.id} onClick={() => onVerify(experiment)}><ShieldCheck size={14} />Last check: {verification[experiment.id].status.replaceAll("_", " ")} · verify again</button>)}
      {experiments.slice(0, 2).map((experiment) => <div className="workspace-downloads" key={`${experiment.id}-downloads`}><span>{experiment.name}</span><button onClick={() => onReport(experiment, "pdf")}><ArrowDownToLine size={13} />PDF report</button></div>)}
    </div>}
  </section>;
}

function ExperimentCard({
  experiment, dataset, running, verification, onRun, onReproduce, onVerify, onReport,
}: {
  experiment: Experiment;
  dataset?: Dataset;
  running: boolean;
  verification?: Verification;
  onRun: () => void;
  onReproduce: () => void;
  onVerify: () => void;
  onReport: (experiment: Experiment, format: "json" | "pdf" | "csv") => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const hasTwoRuns = experiment.run_count >= 2 && experiment.latest_run?.status === "completed";
  return <article className="experiment-card">
    <div className="experiment-card-head"><span className="experiment-symbol"><FlaskConical size={18} /></span><div className="experiment-title"><h2>{experiment.name}</h2><p>{experiment.description || "No description recorded."}</p></div><span className={experiment.latest_run ? `status-pill ${experiment.latest_run.status}` : "status-pill draft"}>{experiment.latest_run?.status ?? "not run"}</span><button className="icon-button quiet" aria-label={detailsOpen ? "Hide configuration" : "Show configuration"} onClick={() => setDetailsOpen(!detailsOpen)}><MoreHorizontal size={18} /></button></div>
    <div className="experiment-meta"><span><Database size={14} />{dataset?.file_name ?? "Dataset unavailable"}</span><span><Settings2 size={14} />{String(experiment.config.algorithm).replaceAll("_", " ")}</span><span><Activity size={14} />{experiment.run_count} {experiment.run_count === 1 ? "run" : "runs"}</span></div>
    {detailsOpen && <div className="config-details"><div><span>Target</span><strong>{String(experiment.config.target_column)}</strong></div><div><span>Seed</span><strong>{String(experiment.config.random_seed)}</strong></div><div><span>Test split</span><strong>{String(Number(experiment.config.test_size) * 100)}%</strong></div><div><span>Preprocessing</span><strong>{String(experiment.config.preprocessing)}</strong></div><div className="config-fingerprint"><span>Imported dataset SHA-256</span><code>{dataset?.sha256 ?? "Not available"}</code></div></div>}
    {experiment.latest_run?.status === "completed" ? <div className="metrics-section"><div className="metrics-heading"><span>Latest measured results</span><span>{dateLabel(experiment.latest_run.completed_at)}</span></div><div className="metric-grid">{Object.entries(experiment.latest_run.metrics).map(([name, value]) => <div className="metric" key={name}><span>{prettyMetric(name)}</span><strong>{(value * 100).toFixed(2)}<small>%</small></strong><div className="metric-track"><span style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} /></div></div>)}</div><div className="run-evidence"><span><Hash size={13} />{experiment.latest_run.dataset_sha256.slice(0, 12)}…</span><span>Python {experiment.latest_run.environment.python ?? "not recorded"}</span><span>Test rows {experiment.latest_run.artifacts.test_rows ?? "—"}</span></div>{experiment.latest_run.artifacts.confusion_matrix && <div className="run-detail-tables"><div><h4>Confusion matrix</h4><div className="preview-table-wrap"><table className="data-table preview-table"><thead><tr><th>Actual / predicted</th>{experiment.latest_run.artifacts.confusion_matrix.labels.map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{experiment.latest_run.artifacts.confusion_matrix.labels.map((label, row) => <tr key={label}><td>{label}</td>{experiment.latest_run!.artifacts.confusion_matrix!.values[row].map((value, column) => <td key={column}>{value}</td>)}</tr>)}</tbody></table></div></div>{experiment.latest_run.artifacts.classification_report && <div><h4>Per-class report</h4><div className="preview-table-wrap"><table className="data-table preview-table"><thead><tr><th>Class</th><th>Precision</th><th>Recall</th><th>F1</th></tr></thead><tbody>{experiment.latest_run.artifacts.confusion_matrix.labels.map((label) => <tr key={label}><td>{label}</td><td>{experiment.latest_run!.artifacts.classification_report![label]?.precision?.toFixed(3) ?? "—"}</td><td>{experiment.latest_run!.artifacts.classification_report![label]?.recall?.toFixed(3) ?? "—"}</td><td>{experiment.latest_run!.artifacts.classification_report![label]?.["f1-score"]?.toFixed(3) ?? "—"}</td></tr>)}</tbody></table></div></div>}</div>}</div> : experiment.latest_run?.status === "failed" ? <div className="run-error"><CircleAlert size={15} /><span>{experiment.latest_run.error_message || "The latest execution failed."}</span></div> : <div className="not-run-state"><Activity size={17} /><span>Configured experiment. Results appear here after an actual local run.</span></div>}
    {verification && <div className={`verification-summary ${verification.status}`}><span className="verification-icon">{verification.status === "verified" ? <ShieldCheck size={16} /> : <CircleAlert size={16} />}</span><span><strong>{verification.status.replaceAll("_", " ")}</strong><small>{verification.summary}</small></span><button className="icon-button quiet" aria-label={verificationOpen ? "Hide verification details" : "Show verification details"} onClick={() => setVerificationOpen(!verificationOpen)}><ChevronDown size={16} /></button></div>}
    {verificationOpen && verification && <div className="verification-detail">
      {verification.comparison && <><h4>Original and reproduced results</h4><div className="preview-table-wrap"><table className="data-table preview-table"><thead><tr><th>Metric</th><th>Original</th><th>Reproduced</th><th>Absolute difference</th><th>Relative difference</th></tr></thead><tbody>{Object.entries(verification.comparison.differences).map(([metric, difference]) => <tr key={metric}><td>{prettyMetric(metric)}</td><td>{verification.comparison!.reference.metrics[metric]?.toFixed(5) ?? "—"}</td><td>{verification.comparison!.reproduced.metrics[metric]?.toFixed(5) ?? "—"}</td><td>{difference.absolute?.toExponential(2) ?? "—"}</td><td>{difference.relative === null ? "Not meaningful" : `${(difference.relative * 100).toFixed(4)}%`}</td></tr>)}</tbody></table></div><div className="comparison-badges"><span className={verification.comparison.datasets_match ? "pass" : "fail"}>Dataset {verification.comparison.datasets_match ? "matches" : "differs"}</span><span className={verification.comparison.configurations_match ? "pass" : "fail"}>Configuration {verification.comparison.configurations_match ? "matches" : "differs"}</span><span className={verification.comparison.environments_match ? "pass" : "fail"}>Environment {verification.comparison.environments_match ? "matches" : "differs"}</span></div></>}
      <h4>Verification evidence</h4><ul className="check-list">{verification.checks.map((check) => <li key={check.name}><span className={check.passed ? "check-pass" : "check-fail"}>{check.passed ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />}</span><span><strong>{prettyMetric(check.name)}</strong><small>{typeof check.evidence === "string" ? check.evidence : JSON.stringify(check.evidence)}</small></span></li>)}</ul>
    </div>}
    {hasTwoRuns && <div className="comparison-details"><span><CheckCircle2 size={14} />Two completed runs available for comparison.</span><button className="text-button" onClick={onVerify}>Run verification <ArrowRight size={14} /></button></div>}
    <div className="experiment-actions"><button className="button button-primary button-small" onClick={onRun} disabled={running}><Play size={14} />{running ? "Running…" : "Run experiment"}</button><button className="button button-secondary button-small" onClick={onReproduce} disabled={running || !experiment.latest_run}><Activity size={14} />Reproduce</button><button className="button button-quiet button-small" onClick={onVerify} disabled={!hasTwoRuns}><ShieldCheck size={14} />Verify</button><div className="action-spacer" /><button className="button button-quiet button-small" onClick={() => onReport(experiment, "pdf")}><ArrowDownToLine size={14} />PDF report</button><button className="button button-quiet button-small" onClick={() => onReport(experiment, "json")}><ArrowDownToLine size={14} />JSON</button></div>
  </article>;
}
