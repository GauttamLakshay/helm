import { contextBridge, ipcRenderer } from 'electron';
import type { HelmAPI } from '../shared/ipc';
import type { TimelineEvent } from '../shared/types';

const api: HelmAPI = {
  availability: id => ipcRenderer.invoke('helm:availability',id),
  setAvailability: (id,scope,target,off) => ipcRenderer.invoke('helm:setAvailability',id,scope,target,off),
  discovery:id=>ipcRenderer.invoke('helm:discovery',id),
  configureDiscovery:(id,settings)=>ipcRenderer.invoke('helm:configureDiscovery',id,settings),
  scanDiscovery:id=>ipcRenderer.invoke('helm:scanDiscovery',id),
  stopDiscovery:id=>ipcRenderer.invoke('helm:stopDiscovery',id),
  dismissDiscovery:(id,key,hide)=>ipcRenderer.invoke('helm:dismissDiscovery',id,key,hide),
  previewDiscovery:(id,key)=>ipcRenderer.invoke('helm:previewDiscovery',id,key),
  saveDiscovery:(id,key,entry)=>ipcRenderer.invoke('helm:saveDiscovery',id,key,entry),
  findSkills: (id,query) => ipcRenderer.invoke('helm:findSkills',id,query),
  stopSkillSharing: id => ipcRenderer.invoke('helm:stopSkillSharing',id),
  shareSkill: (id,key,preview) => ipcRenderer.invoke('helm:shareSkill',id,key,preview),
  readSkill: (id,key) => ipcRenderer.invoke('helm:readSkill',id,key),
  rateSkill: (id,key,updated,work,verdict) => ipcRenderer.invoke('helm:rateSkill',id,key,updated,work,verdict),
  forgeDrafts: id => ipcRenderer.invoke('helm:forgeDrafts',id),
  openForgeDraft: (id,draftId) => ipcRenderer.invoke('helm:openForgeDraft',id,draftId),
  saveForgeDraft: (id,input) => ipcRenderer.invoke('helm:saveForgeDraft',id,input),
  discardForgeDraft: (id,draftId) => ipcRenderer.invoke('helm:discardForgeDraft',id,draftId),
  previewForgeDraft: (id,input) => ipcRenderer.invoke('helm:previewForgeDraft',id,input),
  approveForgeDraft: (id,draftId,expectedUpdatedAt,confirmReviewed) =>
    ipcRenderer.invoke('helm:approveForgeDraft',id,draftId,expectedUpdatedAt,confirmReviewed),
  startForgeFromReview: (id,reviewId,keep,change,includeEvidence) =>
    ipcRenderer.invoke('helm:startForgeFromReview',id,reviewId,keep,change,includeEvidence),
  startForgeFromEntry: (id,entryId) => ipcRenderer.invoke('helm:startForgeFromEntry',id,entryId),
  startForgeFromDiscovery: (id,key,entry) => ipcRenderer.invoke('helm:startForgeFromDiscovery',id,key,entry),
  skillHistory: (id,skillId) => ipcRenderer.invoke('helm:skillHistory',id,skillId),
  diffSkillRevisions: (id,skillId,fromId,toId) => ipcRenderer.invoke('helm:diffSkillRevisions',id,skillId,fromId,toId),
  rollbackSkill: (id,skillId,targetId,expectedActiveId) =>
    ipcRenderer.invoke('helm:rollbackSkill',id,skillId,targetId,expectedActiveId),
  forgeRefinementPrompt: (id,draftId,includeEvidence) =>
    ipcRenderer.invoke('helm:forgeRefinementPrompt',id,draftId,includeEvidence),
  prepareHandoff: (id,options) => ipcRenderer.invoke('helm:prepareHandoff',id,options),
  projectReviews: id => ipcRenderer.invoke('helm:projectReviews',id),
  projectLessons: (id,topic) => ipcRenderer.invoke('helm:projectLessons',id,topic),
  personalLook: () => ipcRenderer.invoke('helm:personalLook'),
  rememberLook: look => ipcRenderer.invoke('helm:rememberLook',look),
  library: (id,query,offset) => ipcRenderer.invoke('helm:library',id,query,offset),
  saveKnowledge: (id,entry,key) => ipcRenderer.invoke('helm:saveKnowledge',id,entry,key),
  removeKnowledge: (id,key) => ipcRenderer.invoke('helm:removeKnowledge',id,key),
  knowledgeBackup: (id,action,password) => ipcRenderer.invoke('helm:knowledgeBackup',id,action,password),
  codeMap: id => ipcRenderer.invoke('helm:codeMap', id),
  localUsage: host => ipcRenderer.invoke('helm:localUsage', host),
  summarizeLog: input => ipcRenderer.invoke('helm:summarizeLog', input),
  checkFeature:(id,index,done)=>ipcRenderer.invoke('helm:checkFeature',id,index,done),
  buildLimit:(id,limit)=>ipcRenderer.invoke('helm:buildLimit',id,limit),
  previewDraft:(id,build,design,phone)=>ipcRenderer.invoke('helm:previewDraft',id,build,design,phone),
  renderBuild:(id,build,design,phone)=>ipcRenderer.invoke('helm:renderBuild',id,build,design,phone),
  buildState: id => ipcRenderer.invoke('helm:buildState', id),
  buildApp: (id,request) => ipcRenderer.invoke('helm:buildApp',id,request),
  stopBuild: id => ipcRenderer.invoke('helm:stopBuild',id),
  openBuild: (id,build,action) => ipcRenderer.invoke('helm:openBuild',id,build,action),
  loadCanvas: id => ipcRenderer.invoke('helm:loadCanvas', id),
  saveCanvas: (id, board) => ipcRenderer.invoke('helm:saveCanvas', id, board),
  capturePage: (id, url, format) => ipcRenderer.invoke('helm:capturePage', id, url, format),
  runCanvasAgent: (id, task) => ipcRenderer.invoke('helm:runCanvasAgent', id, task),
  launchAccess: (id, access) => ipcRenderer.invoke('helm:launchAccess', id, access),
  addLauncher: (id, spec) => ipcRenderer.invoke('helm:addLauncher', id, spec),
  removeLauncher: (id, profile) => ipcRenderer.invoke('helm:removeLauncher', id, profile),
  agentActivity: id => ipcRenderer.invoke('helm:agentActivity', id),
  pairPanel: (id, enabled) => ipcRenderer.invoke('helm:pairPanel', id, enabled),
  relayState: (projectId) => ipcRenderer.invoke('helm:relayState', projectId),
  replyRelay: (projectId, id, reply) => ipcRenderer.invoke('helm:replyRelay', projectId, id, reply),
  onRelayChange: (listener) => {
    const notify = () => listener();
    ipcRenderer.on('helm:relayChanged', notify);
    return () => { ipcRenderer.removeListener('helm:relayChanged', notify); };
  },
  pickDirectory: () => ipcRenderer.invoke('helm:pickDirectory'),
  getAppInfo: () => ipcRenderer.invoke('helm:getAppInfo'),

  listProjects: () => ipcRenderer.invoke('helm:listProjects'),
  createProject: (input) => ipcRenderer.invoke('helm:createProject', input),
  updateProject: (projectId, patch) => ipcRenderer.invoke('helm:updateProject', projectId, patch),
  deleteProject: (projectId) => ipcRenderer.invoke('helm:deleteProject', projectId),
  getProjectState: (projectId) => ipcRenderer.invoke('helm:getProjectState', projectId),

  saveAgent: (input) => ipcRenderer.invoke('helm:saveAgent', input),
  deleteAgent: (agentId) => ipcRenderer.invoke('helm:deleteAgent', agentId),

  estimateWorkflow: (input) => ipcRenderer.invoke('helm:estimateWorkflow', input),
  startWorkflow: (input) => ipcRenderer.invoke('helm:startWorkflow', input),
  pauseWorkflow: (runId) => ipcRenderer.invoke('helm:pauseWorkflow', runId),
  resumeWorkflow: (runId) => ipcRenderer.invoke('helm:resumeWorkflow', runId),
  cancelWorkflow: (runId) => ipcRenderer.invoke('helm:cancelWorkflow', runId),
  resolveApproval: (approvalId, decision) => ipcRenderer.invoke('helm:resolveApproval', approvalId, decision),

  getGitStatus: (projectId) => ipcRenderer.invoke('helm:getGitStatus', projectId),
  getFileDiff: (projectId, relativePath) => ipcRenderer.invoke('helm:getFileDiff', projectId, relativePath),
  createSnapshot: (projectId, label) => ipcRenderer.invoke('helm:createSnapshot', projectId, label),
  rollbackSnapshot: (projectId, snapshotId) => ipcRenderer.invoke('helm:rollbackSnapshot', projectId, snapshotId),
  runProjectTests: (projectId, command) => ipcRenderer.invoke('helm:runProjectTests', projectId, command),

  saveMemory: (input) => ipcRenderer.invoke('helm:saveMemory', input),
  deleteMemory: (memoryId) => ipcRenderer.invoke('helm:deleteMemory', memoryId),

  listCredentialStatuses: () => ipcRenderer.invoke('helm:listCredentialStatuses'),
  saveProviderConfig: (input) => ipcRenderer.invoke('helm:saveProviderConfig', input),
  revokeProviderCredential: (providerId) => ipcRenderer.invoke('helm:revokeProviderCredential', providerId),
  testProviderConnection: (providerId,id) => ipcRenderer.invoke('helm:testProviderConnection', providerId,id),
  listAuditLogs: (projectId) => ipcRenderer.invoke('helm:listAuditLogs', projectId),

  onEvent: (listener) => {
    const handler = (_evt: Electron.IpcRendererEvent, payload: TimelineEvent) => listener(payload);
    ipcRenderer.on('helm:event', handler);
    return () => ipcRenderer.removeListener('helm:event', handler);
  },
  onStateChanged: (listener) => {
    const handler = (_evt: Electron.IpcRendererEvent, payload: { projectId: string }) => listener(payload);
    ipcRenderer.on('helm:stateChanged', handler);
    return () => ipcRenderer.removeListener('helm:stateChanged', handler);
  },

  getOptimizerOverview: (projectId) => ipcRenderer.invoke('helm:getOptimizerOverview', projectId),
  compileContextPreview: (projectId, objective, mode) => ipcRenderer.invoke('helm:compileContextPreview', projectId, objective, mode),
  evaluateDelegation: (projectId, objective, mode) => ipcRenderer.invoke('helm:evaluateDelegation', projectId, objective, mode),
  runVerification: (projectId) => ipcRenderer.invoke('helm:runVerification', projectId),
  recordRoutingFeedback: (projectId, providerId, model, category, accepted) =>
    ipcRenderer.invoke('helm:recordRoutingFeedback', projectId, providerId, model, category, accepted),
  setProviderTokenLimit: (providerId, maxTokens) => ipcRenderer.invoke('helm:setProviderTokenLimit', providerId, maxTokens),
  runBenchmark: (projectId, taskTitle, objective, simulated) =>
    ipcRenderer.invoke('helm:runBenchmark', projectId, taskTitle, objective, simulated),
  getHostStatuses: () => ipcRenderer.invoke('helm:getHostStatuses'),
  connectHost: (host, workspacePath) => ipcRenderer.invoke('helm:connectHost', host, workspacePath),
  disconnectHost: (host) => ipcRenderer.invoke('helm:disconnectHost', host),
  verifyHost: (host, workspacePath) => ipcRenderer.invoke('helm:verifyHost', host, workspacePath),
  listNativeSessions: () => ipcRenderer.invoke('helm:listNativeSessions'),
  listNativeTasks: (projectId) => ipcRenderer.invoke('helm:listNativeTasks', projectId),
  reorderAgents: (projectId, orderedIds) => ipcRenderer.invoke('helm:reorderAgents', projectId, orderedIds),

  getHeadState: (projectId) => ipcRenderer.invoke('helm:getHeadState', projectId),
  setHeadAgent: (projectId, agentId) => ipcRenderer.invoke('helm:setHeadAgent', projectId, agentId),
  sendHeadMessage: (input) => ipcRenderer.invoke('helm:sendHeadMessage', input),
  newHeadSession: (projectId, title) => ipcRenderer.invoke('helm:newHeadSession', projectId, title),

  getSupervisorState: (projectId) => ipcRenderer.invoke('helm:getSupervisorState', projectId),
  configureSupervisor: (projectId, patch) => ipcRenderer.invoke('helm:configureSupervisor', projectId, patch),
  reviewWithSupervisor: (projectId, trigger, contextLevel, force) =>
    ipcRenderer.invoke('helm:reviewWithSupervisor', projectId, trigger, contextLevel, force),
  sendSupervisorMessage: (projectId, message, contextLevel) =>
    ipcRenderer.invoke('helm:sendSupervisorMessage', projectId, message, contextLevel),
  deliverSupervisorReportToHead: (projectId, reportId) =>
    ipcRenderer.invoke('helm:deliverSupervisorReportToHead', projectId, reportId),
  scanArtifacts: (projectId, extractVideoKeyframes) =>
    ipcRenderer.invoke('helm:scanArtifacts', projectId, extractVideoKeyframes),
  runSupervisorComparison: (projectId, taskTitle, simulated) =>
    ipcRenderer.invoke('helm:runSupervisorComparison', projectId, taskTitle, simulated),
};

contextBridge.exposeInMainWorld('helm', api);
