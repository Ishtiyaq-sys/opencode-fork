import HomeFooter from "../feature-plugins/home/footer"
import HomeToday from "../feature-plugins/home/today"
import HomeOverview from "../feature-plugins/home/overview"
import PromptBtw from "../feature-plugins/prompt/btw"
import PromptFooter from "../feature-plugins/prompt/footer"
import SidebarContext from "../feature-plugins/sidebar/context"
import SidebarFooter from "../feature-plugins/sidebar/footer"
import SidebarLimit from "../feature-plugins/sidebar/limit"
import SidebarMcp from "../feature-plugins/sidebar/mcp"
import SidebarHarness from "../feature-plugins/sidebar/harness"
import SidebarMissingTool from "../feature-plugins/sidebar/missing-tool"
import SidebarOrchestration from "../feature-plugins/sidebar/orchestration"
import SidebarTodo from "../feature-plugins/sidebar/todo"
import SidebarWorkspace from "../feature-plugins/sidebar/workspace"
import DiffViewer from "../feature-plugins/system/diff-viewer"
import Blocks from "../feature-plugins/system/blocks"
import ProjectPlugins from "../feature-plugins/system/project-plugins"
import Automations from "../feature-plugins/system/automations"
import SafetySwitches from "../feature-plugins/system/safety-switches"
import TaskModels from "../feature-plugins/system/task-models"
import Settings from "../feature-plugins/system/settings"
import RecipePlugin from "../feature-plugins/system/recipe"
import HowPlugin from "../feature-plugins/system/how"
import FindPlugin from "../feature-plugins/system/find"
import ConnectPlugin from "../feature-plugins/system/connect"
import AddModelPlugin from "../feature-plugins/system/add-model"
import HarnessMenuPlugin from "../feature-plugins/system/harness-menu"
import DoctorPlugin from "../feature-plugins/system/doctor"
import CenterPlugin from "../feature-plugins/system/center"
import SetupWizardPlugin from "../feature-plugins/system/setup-wizard"
import RunReport from "../feature-plugins/system/run-report"
import RunReplay from "../feature-plugins/system/run-replay"
import SteerBar from "../feature-plugins/system/steer-bar"
import Board from "../feature-plugins/system/board"
import Floor from "../feature-plugins/system/floor"
import Admission from "../feature-plugins/system/admission"
import StudyMode from "../feature-plugins/system/study-mode"
import Ultimate from "../feature-plugins/system/ultimate"
import Notifications from "../feature-plugins/system/notifications"
import Plugins from "../feature-plugins/system/plugins"
import Storybook from "../feature-plugins/system/storybook"
import Stats from "../feature-plugins/system/stats"
import HarnessSnapshotPlugin from "../feature-plugins/system/snapshot"
import CompanionPlugin from "../feature-plugins/system/companion"
import NexusPlugin from "../feature-plugins/system/nexus"
import BlackboardPlugin from "../feature-plugins/system/blackboard"
import ArtifactsPlugin from "../feature-plugins/system/artifacts"
import WhyPlugin from "../feature-plugins/system/why"
import ContextPlugin from "../feature-plugins/system/context"
import MemoryPlugin from "../feature-plugins/system/memory"
import LearningPlugin from "../feature-plugins/system/learning"
import RuntimePlugin from "../feature-plugins/system/runtime"
import EvolutionPlugin from "../feature-plugins/system/evolution"
import ContextExplorerPlugin from "../feature-plugins/system/context-explorer"
import IntelligencePlugin from "../feature-plugins/system/intelligence"
import RecoveryPlugin from "../feature-plugins/system/recovery"
import SystemCenterPlugin from "../feature-plugins/system/system-center"
import NeedsYouPlugin from "../feature-plugins/system/needs-you"
import KeysPlugin from "../feature-plugins/system/keys"
import PerfPlugin from "../feature-plugins/system/perf"
import ViewPlugin from "../feature-plugins/system/view"
import ChangeDrawer from "../feature-plugins/system/change-drawer"
import PackPicker from "../feature-plugins/system/pack-picker"
import SkillPoolView from "../feature-plugins/system/skill-pool"
import VersionsPlugin from "../feature-plugins/system/versions"
import Latex from "@opencode/latex/plugin"
import Merman from "@opencode/merman/plugin"

export const builtins = () => [
  HomeFooter,
  HomeToday,
  HomeOverview,
  PromptFooter,
  PromptBtw,
  SidebarContext,
  SidebarLimit,
  SidebarMcp,
  SidebarHarness,
  SidebarMissingTool,
  SidebarOrchestration,
  SidebarTodo,
  SidebarWorkspace,
  SidebarFooter,
  Blocks,
  ProjectPlugins,
  Automations,
  SafetySwitches,
  TaskModels,
  Settings,
  RecipePlugin,
  HowPlugin,
  FindPlugin,
  ConnectPlugin,
  AddModelPlugin,
  HarnessMenuPlugin,
  DoctorPlugin,
  CenterPlugin,
  SetupWizardPlugin,
  RunReport,
  RunReplay,
  SteerBar,
  Board,
  Floor,
  ChangeDrawer,
  PackPicker,
  SkillPoolView,
  VersionsPlugin,
  Admission,
  StudyMode,
  Ultimate,
  Notifications,
  Plugins,
  Stats,
  HarnessSnapshotPlugin,
  CompanionPlugin,
  NexusPlugin,
  BlackboardPlugin,
  ArtifactsPlugin,
  WhyPlugin,
  ContextPlugin,
  MemoryPlugin,
  LearningPlugin,
  RuntimePlugin,
  EvolutionPlugin,
  ContextExplorerPlugin,
  IntelligencePlugin,
  RecoveryPlugin,
  SystemCenterPlugin,
  NeedsYouPlugin,
  KeysPlugin,
  PerfPlugin,
  ViewPlugin,
  Merman,
  Latex,
  // The storybook is a development tool; keep its route and palette commands out of
  // normal launches and register it only for OPENCODE_STORY runs.
  ...(process.env.OPENCODE_STORY ? [Storybook] : []),
  DiffViewer,
]
