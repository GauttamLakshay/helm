import { AssistantAccess } from './components/AssistantAccess';
import { EvolvePanel } from './components/EvolvePanel';
import { BuildPanel } from './components/BuildPanel';
import { Toolbox } from './components/Toolbox';
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, FolderPlus, Layers, Users } from 'lucide-react';
import { ProjectNav, type TabId } from './components/ProjectNav';
import { HelmEmblem } from './components/HelmEmblem';
import type {
  AuditLogEntry,
  HeadStateSnapshot,
  HostSetupStatus,
  NativeAgentSession,
  NativeQueueTask,
  OperationMode,
  OptimizerOverview,
  ProjectRecord,
  ProjectSnapshotState,
  ProviderCredentialStatus,
  ProviderId,
  SupervisorStateSnapshot,
  TimelineEvent,
  WorkflowMode,
} from '@shared/types';
import type { CreateProjectInput, SaveAgentInput, SaveMemoryInput } from '@shared/ipc';
import { getBridgeAPI, hasBridgeAPI } from './api';
import { AgentConfigDrawer } from './components/AgentConfigDrawer';
import { ApprovalModal } from './components/ApprovalModal';
import { BenchmarksPanel } from './components/BenchmarksPanel';
import { ChangesPanel } from './components/ChangesPanel';
import { HeadChatPanel } from './components/HeadChatPanel';
import { MemoryPanel } from './components/MemoryPanel';
import { NewProjectModal } from './components/NewProjectModal';
import { ProvidersSettings } from './components/ProvidersSettings';
import { Sidebar } from './components/Sidebar';
import { SupervisorPanel } from './components/SupervisorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { UsageDashboard } from './components/UsageDashboard';
import { AgentsCorner } from './components/AgentsCorner';
import { RelayPanel, type ConnectionStatus } from './components/RelayPanel';
import { ProjectCanvas } from './components/ProjectCanvas';
import { WorkflowGraph } from './components/WorkflowGraph';

export const App: React.FC = () => {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectState, setProjectState] = useState<ProjectSnapshotState | null>(null);
  const [headState, setHeadState] = useState<HeadStateSnapshot | null>(null);
  const [supervisorState, setSupervisorState] = useState<SupervisorStateSnapshot | null>(null);
  const [optimizer, setOptimizer] = useState<OptimizerOverview | null>(null);
  const [hosts, setHosts] = useState<HostSetupStatus[]>([]);
  const [nativeSessions, setNativeSessions] = useState<NativeAgentSession[]>([]);
  const [nativeTasks, setNativeTasks] = useState<NativeQueueTask[]>([]);
  const [providerStatuses, setProviderStatuses] = useState<Record<string, 'connected' | 'unconfigured' | 'unavailable' | 'error'>>({});
  const [tab, setTab] = useState<TabId>('head');
  const [review,setReview] = useState<{projectId:string;buildId:string}>();
  useEffect(()=>{if(tab!=='evolve')setReview(undefined);},[tab]);
  const [showNewProject, setShowNewProject] = useState(false);
  const [showWorkshop, setShowWorkshop] = useState(false);
  const [connection, setConnection] = useState<ConnectionStatus>();
  const [showInspector, setShowInspector] = useState(false);
  const [credStatuses, setCredStatuses] = useState<ProviderCredentialStatus[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [appInfo, setAppInfo] = useState<{ version: string; platform: string; encryptionBackend: string } | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const loadProjectState = useCallback(async (projectId: string) => {
    const api = getBridgeAPI();
    const [state, opt, head, sup, sess, nTasks] = await Promise.all([
      api.getProjectState(projectId),
      api.getOptimizerOverview(projectId),
      api.getHeadState(projectId),
      api.getSupervisorState(projectId),
      api.listNativeSessions(),
      api.listNativeTasks(projectId),
    ]);
    setProjectState(state);
    setOptimizer(opt);
    setHeadState(head);
    setSupervisorState(sup);
    setNativeSessions(sess);
    setNativeTasks(nTasks);
    setHosts(opt.hosts);
    setAuditLogs(state.auditLogs);
  }, []);

  const refreshGlobal = useCallback(async () => {
    if (!hasBridgeAPI()) {
      setBootError('Desktop IPC bridge not detected. Run Helm via Electron (`npm run dev` or `npm start`).');
      return;
    }
    const api = getBridgeAPI();
    const [info, list, creds, hostList] = await Promise.all([
      api.getAppInfo(),
      api.listProjects(),
      api.listCredentialStatuses(),
      api.getHostStatuses(),
    ]);
    setAppInfo(info);
    setProjects(list);
    setCredStatuses(creds);
    setHosts(hostList);
    // Only probe legacy providers on startup for an existing non-relay workspace.
    if (list.length && !list[0].relayOnly) void Promise.all(
      (['codex', 'claude-agent', 'antigravity', 'mock'] as ProviderId[]).map((pid) =>
        api.testProviderConnection(pid,list[0].id).then((r) => [pid, r.status] as const).catch(() => [pid, 'unavailable'] as const)
      )
    ).then((pairs) => setProviderStatuses(Object.fromEntries(pairs)));
    if (list.length > 0 && !activeProjectId) {
      setActiveProjectId(list[0].id);
      if(list[0].relayOnly)setTab('build');
      await loadProjectState(list[0].id);
    } else if (list.length === 0) {
      setAuditLogs(await api.listAuditLogs());
    }
  }, [activeProjectId, loadProjectState]);

  useEffect(() => {
    void refreshGlobal();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showWorkshop) {
        setShowWorkshop(false);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setShowWorkshop((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showWorkshop]);

  useEffect(() => {
    if (!hasBridgeAPI()) return;
    const api = getBridgeAPI();
    const unsubState = api.onStateChanged(({ projectId }) => {
      if (projectId === activeProjectId) {
        void loadProjectState(projectId);
      }
    });
    const unsubEvt = api.onEvent((evt: TimelineEvent) => {
      if (evt.projectId !== activeProjectId) return;
      if (evt.type === 'stream_delta' && evt.taskId) {
        setProjectState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            tasks: prev.tasks.map((t) =>
              t.id === evt.taskId ? { ...t, streamText: t.streamText + evt.message } : t
            ),
          };
        });
        return;
      }
      setProjectState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          events: [...prev.events.slice(-249), evt],
        };
      });
    });
    return () => {
      unsubState();
      unsubEvt();
    };
  }, [activeProjectId, loadProjectState]);

  const handleSelectProject = async (id: string) => {
    setActiveProjectId(id);
    await loadProjectState(id);
    if (tab === 'providers') setTab('head');
  };

  const handleCreateProject = async (input: CreateProjectInput) => {
    const api = getBridgeAPI();
    const created = await api.createProject(input);
    const list = await api.listProjects();
    setProjects(list);
    setActiveProjectId(created.project.id);
    setProjectState(created);
    setHeadState(await api.getHeadState(created.project.id));
    setTab(input.preset==='relay' ? 'build' : 'head');
  };

  const handleDeleteProject = async (projectId: string) => {
    const api = getBridgeAPI();
    await api.deleteProject(projectId);
    const list = await api.listProjects();
    setProjects(list);
    if (list.length > 0) {
      setActiveProjectId(list[0].id);
      await loadProjectState(list[0].id);
    } else {
      setActiveProjectId(null);
      setProjectState(null);
    }
  };

  const handleSaveAgent = async (input: SaveAgentInput) => {
    const api = getBridgeAPI();
    await api.saveAgent(input);
    if (activeProjectId) await loadProjectState(activeProjectId);
  };

  const handleDeleteAgent = async (agentId: string) => {
    const api = getBridgeAPI();
    await api.deleteAgent(agentId);
    if (activeProjectId) await loadProjectState(activeProjectId);
  };

  const handleChangeOpMode = async (mode: OperationMode) => {
    if (!activeProjectId) return;
    await getBridgeAPI().updateProject(activeProjectId, { operationMode: mode });
    await loadProjectState(activeProjectId);
  };

  const handleStartWorkflow = async (
    objective: string,
    mode: WorkflowMode,
    opMode: OperationMode,
    useIsolatedWorktrees: boolean
  ) => {
    if (!activeProjectId) return;
    await getBridgeAPI().startWorkflow({
      projectId: activeProjectId,
      objective,
      mode,
      operationMode: opMode,
      useIsolatedWorktrees,
    });
    await loadProjectState(activeProjectId);
  };

  const handleSaveProvider = async (providerId: ProviderId, apiKey: string, baseUrl: string) => {
    const api = getBridgeAPI();
    await api.saveProviderConfig({ providerId, apiKey: apiKey || undefined, baseUrl: baseUrl || undefined });
    setCredStatuses(await api.listCredentialStatuses());
    setAuditLogs(await api.listAuditLogs(activeProjectId ?? undefined));
  };

  const handleRevokeProvider = async (providerId: ProviderId) => {
    const api = getBridgeAPI();
    await api.revokeProviderCredential(providerId);
    setCredStatuses(await api.listCredentialStatuses());
    setAuditLogs(await api.listAuditLogs(activeProjectId ?? undefined));
  };

  const handleSaveMemory = async (input: SaveMemoryInput) => {
    await getBridgeAPI().saveMemory(input);
    if (activeProjectId) await loadProjectState(activeProjectId);
  };

  const handleDeleteMemory = async (id: string) => {
    await getBridgeAPI().deleteMemory(id);
    if (activeProjectId) await loadProjectState(activeProjectId);
  };

  const pendingApprovals = projectState?.approvals.filter((a) => a.status === 'pending').length ?? 0;
  const hasRightRail = Boolean(projectState && tab !== 'providers' && showInspector);

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand project-switch" data-toggle="workshop" aria-label="Projects" aria-expanded={showWorkshop}
          onClick={() => setShowWorkshop(v => !v)} title="Switch or open a project (Ctrl+B)">
          <Layers size={26} strokeWidth={1.7} className="helm-mark"/>Helm
          <span className="project-name">{projectState?.project.name ?? 'Projects'}</span><ChevronDown size={14}/>
        </button>
        {projectState && <ProjectNav tab={tab} select={setTab} exceptions={supervisorState?.pendingExceptionCount ?? 0}
          changes={projectState.git.changedFiles.length}/>}
        <div className="top-actions">
          {projectState && (projectState.project.relayOnly || projectState.agents.some(a => a.providerId === 'relay')) && (
            <RelayPanel onStatus={setConnection} key={projectState.project.id} project={projectState.project} agents={projectState.agents} />
          )}
          {pendingApprovals > 0 && (
            <span className="tag tag-warn" title="Approval pending">
              <span className="status-dot pulse" style={{ background: 'var(--status-warn)' }} />
              {pendingApprovals} pending
            </span>
          )}
          {projectState && tab !== 'providers' && (
            <button className="btn team-toggle" onClick={() => setShowInspector(v=>!v)}
              aria-expanded={showInspector} title="Show or hide Agents Corner and team settings">
              <Users size={15}/> Team
            </button>
          )}
        </div>
      </header>

      <div className={`workspace-grid ${!hasRightRail ? 'no-right' : ''}`}>
        <Sidebar
          open={showWorkshop}
          onClose={() => setShowWorkshop(false)}
          projects={projects}
          activeProjectId={activeProjectId}
          providersActive={tab === 'providers'}
          tasks={projectState?.tasks ?? []}
          runs={projectState?.runs ?? []}
          onSelectProject={handleSelectProject}
          onNewProject={() => setShowNewProject(true)}
          onDeleteProject={handleDeleteProject}
          onOpenProviders={async () => {
            setTab('providers');
            if (hasBridgeAPI()) {
              setCredStatuses(await getBridgeAPI().listCredentialStatuses());
              setAuditLogs(await getBridgeAPI().listAuditLogs(activeProjectId ?? undefined));
            }
          }}
        />

        <main className="main-stage">
          {projectState && (
            <ApprovalModal
              approvals={projectState.approvals}
              onResolve={async (id, decision) => {
                await getBridgeAPI().resolveApproval(id, decision);
                await loadProjectState(projectState.project.id);
              }}
            />
          )}

          <div className={tab === 'canvas' && projectState ? 'stage-body canvas-stage' : 'stage-body'}>
            {bootError && (
              <div className="surface" style={{ maxWidth: 640, margin: '0 auto 16px', borderColor: 'rgba(239,107,115,0.4)', color: '#f49ca1' }}>
                {bootError}
              </div>
            )}

            {projectState && <div hidden={tab !== 'build'}>
              <BuildPanel key={projectState.project.id} project={projectState.project} active={tab==='build'}
                review={buildId=>{setReview({projectId:projectState.project.id,buildId}); setTab('evolve');}}/>
            </div>}
            {projectState && <div hidden={tab !== 'head'}>
                  <HeadChatPanel
                    key={projectState.project.id}
                    connection={connection?.projectId === projectState.project.id ? connection : undefined}
                    onOpenTeam={() => setShowInspector(true)}
                    agents={projectState.agents}
                    headState={headState}
                    maxDelegationRounds={projectState.project.maxDelegationRounds ?? 5}
                    onChangeMaxRounds={async (rounds) => {
                      await getBridgeAPI().updateProject(projectState.project.id, { maxDelegationRounds: rounds });
                      await loadProjectState(projectState.project.id);
                    }}
                    onSelectHeadAgent={async (agentId) => {
                      const next = await getBridgeAPI().setHeadAgent(projectState.project.id, agentId);
                      setHeadState(next);
                      await loadProjectState(projectState.project.id);
                    }}
                    onSendMessage={async (message, mode, autoVerify) => {
                      await getBridgeAPI().sendHeadMessage({
                        projectId: projectState.project.id,
                        message,
                        mode,
                        autoVerify,
                      });
                      await loadProjectState(projectState.project.id);
                    }}
                    onNewSession={async () => {
                      const next = await getBridgeAPI().newHeadSession(projectState.project.id);
                      setHeadState(next);
                    }}
                    onAnalyze={(message, mode) =>
                      getBridgeAPI().evaluateDelegation(projectState.project.id, message, mode)
                    }
                    onFeedback={async (pid, model, cat, accepted) => {
                      await getBridgeAPI().recordRoutingFeedback(projectState.project.id, pid, model, cat, accepted);
                      setOptimizer(await getBridgeAPI().getOptimizerOverview(projectState.project.id));
                    }}
                  />
            </div>}
            {(tab === 'head' || tab === 'build') && projectState ? null : tab === 'providers' ? (
              <div className="stage-inner">
                {!projectState && <button className="btn" style={{alignSelf:'start'}} onClick={()=>setTab('head')}>Back to home</button>}
                <ProvidersSettings
                  relayOnly={projectState?.project.relayOnly}
                  encryptionBackend={appInfo?.encryptionBackend ?? 'unknown'}
                  statuses={credStatuses}
                  auditLogs={auditLogs}
                  hosts={hosts}
                  nativeSessions={nativeSessions}
                  nativeTasks={nativeTasks}
                  activeWorkspacePath={projectState?.project.workspacePath}
                  onSaveConfig={handleSaveProvider}
                  onRevoke={handleRevokeProvider}
                  onTest={async (pid) => {
                    const res = await getBridgeAPI().testProviderConnection(pid,projectState?.project.id);
                    setProviderStatuses((prev) => ({ ...prev, [pid]: res.status }));
                    return res;
                  }}
                  onConnectHost={async (host) => {
                    if (!projectState) return;
                    await getBridgeAPI().connectHost(host, projectState.project.workspacePath);
                    setHosts(await getBridgeAPI().getHostStatuses());
                    setAuditLogs(await getBridgeAPI().listAuditLogs(activeProjectId ?? undefined));
                  }}
                  onDisconnectHost={async (host) => {
                    await getBridgeAPI().disconnectHost(host);
                    setHosts(await getBridgeAPI().getHostStatuses());
                    setAuditLogs(await getBridgeAPI().listAuditLogs(activeProjectId ?? undefined));
                  }}
                  onVerifyHost={(host) =>
                    getBridgeAPI().verifyHost(host, projectState?.project.workspacePath ?? '')
                  }
                />
              </div>
            ) : !projectState ? (
              <div className="welcome-canvas">
                <HelmEmblem/>
                <h1>Welcome to Helm</h1>
                <p>Choose a project folder to start. An empty folder works for a new idea.</p>
                <button className="btn btn-primary open-folder" onClick={() => setShowNewProject(true)}>
                  <FolderPlus size={16}/> Open a project
                </button>
                <button className="btn btn-ghost" onClick={() => setTab('providers')}>AI settings</button>
              </div>
            ) : tab === 'canvas' ? (
              <ProjectCanvas key={projectState.project.id} project={projectState.project} agents={projectState.agents} />
            ) : (
              <div className="stage-inner">
                {tab === 'evolve' ? (
                  <EvolvePanel key={projectState.project.id} id={projectState.project.id} memory={projectState.memory} review={review?.projectId===projectState.project.id ? review.buildId : undefined}/>
                ) : tab === 'toolbox' ? (
                  <Toolbox key={projectState.project.id} id={projectState.project.id}/>
                ) : tab === 'supervisor' ? (
                  <SupervisorPanel
                    agents={projectState.agents}
                    state={supervisorState}
                    onConfigure={async (patch) => {
                      const next = await getBridgeAPI().configureSupervisor(projectState.project.id, patch);
                      setSupervisorState(next);
                      await loadProjectState(projectState.project.id);
                    }}
                    onReview={async (ctxLevel, force) => {
                      await getBridgeAPI().reviewWithSupervisor(projectState.project.id, 'on_demand', ctxLevel, force);
                      await loadProjectState(projectState.project.id);
                    }}
                    onSendMessage={async (message, ctxLevel) => {
                      await getBridgeAPI().sendSupervisorMessage(projectState.project.id, message, ctxLevel);
                      await loadProjectState(projectState.project.id);
                    }}
                    onDeliverToHead={async (reportId) => {
                      await getBridgeAPI().deliverSupervisorReportToHead(projectState.project.id, reportId);
                      await loadProjectState(projectState.project.id);
                    }}
                    onScanArtifacts={async () => {
                      await getBridgeAPI().scanArtifacts(projectState.project.id, true);
                      await loadProjectState(projectState.project.id);
                    }}
                    onRunComparison={async () => {
                      await getBridgeAPI().runSupervisorComparison(projectState.project.id, 'Regression review comparison', true);
                      await loadProjectState(projectState.project.id);
                    }}
                  />
                ) : tab === 'workflow' ? (
                  <WorkflowGraph
                    agents={projectState.agents}
                    activeRun={projectState.activeRun}
                    tasks={projectState.tasks}
                    handoffs={projectState.handoffs}
                    defaultWorkflowMode={projectState.project.defaultWorkflowMode}
                    operationMode={projectState.project.operationMode}
                    lastPacket={optimizer?.lastPacket ?? null}
                    lastDecision={optimizer?.lastDecision ?? null}
                    lastVerification={optimizer?.lastVerification ?? null}
                    onChangeOperationMode={handleChangeOpMode}
                    onEstimate={(obj, mode, opMode) =>
                      getBridgeAPI().estimateWorkflow({
                        projectId: projectState.project.id,
                        objective: obj,
                        mode,
                        operationMode: opMode,
                      })
                    }
                    onAnalyze={async (obj, mode) => {
                      await getBridgeAPI().evaluateDelegation(projectState.project.id, obj, mode);
                      setOptimizer(await getBridgeAPI().getOptimizerOverview(projectState.project.id));
                    }}
                    onVerify={async () => {
                      await getBridgeAPI().runVerification(projectState.project.id);
                      setOptimizer(await getBridgeAPI().getOptimizerOverview(projectState.project.id));
                    }}
                    onStart={handleStartWorkflow}
                    onPause={async (runId) => {
                      await getBridgeAPI().pauseWorkflow(runId);
                      await loadProjectState(projectState.project.id);
                    }}
                    onResume={async (runId) => {
                      await getBridgeAPI().resumeWorkflow(runId);
                      await loadProjectState(projectState.project.id);
                    }}
                    onCancel={async (runId) => {
                      await getBridgeAPI().cancelWorkflow(runId);
                      await loadProjectState(projectState.project.id);
                    }}
                  />
                ) : tab === 'timeline' ? (
                  <TimelinePanel
                    agents={projectState.agents}
                    tasks={projectState.tasks}
                    handoffs={projectState.handoffs}
                    events={projectState.events}
                  />
                ) : tab === 'changes' ? (
                  <ChangesPanel
                    projectId={projectState.project.id}
                    git={projectState.git}
                    snapshots={projectState.snapshots}
                    locks={projectState.locks}
                    defaultTestCommand={projectState.project.testCommand}
                    onRefreshGit={() => loadProjectState(projectState.project.id)}
                    onGetDiff={(rel) => getBridgeAPI().getFileDiff(projectState.project.id, rel)}
                    onCreateSnapshot={async (label) => {
                      await getBridgeAPI().createSnapshot(projectState.project.id, label);
                      await loadProjectState(projectState.project.id);
                    }}
                    onRollbackSnapshot={async (snapId) => {
                      const res = await getBridgeAPI().rollbackSnapshot(projectState.project.id, snapId);
                      await loadProjectState(projectState.project.id);
                      return res;
                    }}
                    onRunTests={(cmd) => getBridgeAPI().runProjectTests(projectState.project.id, cmd)}
                  />
                ) : tab === 'usage' ? (
                  <UsageDashboard
                    usage={projectState.usage}
                    reservations={optimizer?.reservations}
                    routingStats={optimizer?.routingStats}
                    onFeedback={async (pid, model, cat, accepted) => {
                      await getBridgeAPI().recordRoutingFeedback(projectState.project.id, pid, model, cat, accepted);
                      setOptimizer(await getBridgeAPI().getOptimizerOverview(projectState.project.id));
                    }}
                  />
                ) : tab === 'benchmarks' ? (
                  <BenchmarksPanel
                    benchmarks={optimizer?.benchmarks ?? []}
                    onRunBenchmark={async (title, obj, sim) => {
                      await getBridgeAPI().runBenchmark(projectState.project.id, title, obj, sim);
                      setOptimizer(await getBridgeAPI().getOptimizerOverview(projectState.project.id));
                    }}
                  />
                ) : (
                  <MemoryPanel
                    projectId={projectState.project.id}
                    memory={projectState.memory}
                    health={optimizer?.memoryHealth}
                    onSaveMemory={handleSaveMemory}
                    onDeleteMemory={handleDeleteMemory}
                  />
                )}
              </div>
            )}
          </div>
        </main>

        {hasRightRail && projectState && (
          <AgentConfigDrawer
            relayOnly={projectState.project.relayOnly}
            projectId={projectState.project.id}
            agents={projectState.agents}
            providerStatuses={providerStatuses}
            onSaveAgent={handleSaveAgent}
            onDeleteAgent={handleDeleteAgent}
            onReorderAgents={async (orderedIds) => {
              await getBridgeAPI().reorderAgents(projectState.project.id, orderedIds);
              await loadProjectState(projectState.project.id);
            }}
          >
            <AssistantAccess key={"access-"+projectState.project.id} projectId={projectState.project.id}/>
            <AgentsCorner key={projectState.project.id} projectId={projectState.project.id} agents={projectState.agents}
              tasks={projectState.tasks} native={nativeTasks}/>
          </AgentConfigDrawer>
        )}
      </div>

      {showNewProject && (
        <NewProjectModal
          onClose={() => setShowNewProject(false)}
          onPickDirectory={() => getBridgeAPI().pickDirectory()}
          onCreate={handleCreateProject}
        />
      )}
    </div>
  );
};
