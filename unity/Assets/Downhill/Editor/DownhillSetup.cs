// One-click project setup and command-line builds.
//   Menu: DOWNHILL > Set Up Project  (URP asset, Linear colour, main scene in Build Settings)
//   Menu: DOWNHILL > Build Windows
//   Batch: Unity.exe -batchmode -quit -projectPath <unity> -executeMethod Downhill.EditorTools.DownhillSetup.BuildWindows
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

namespace Downhill.EditorTools
{
    public static class DownhillSetup
    {
        const string ScenePath = "Assets/Downhill/Scenes/Main.unity";
        const string UrpPath = "Assets/Downhill/Settings/DownhillURP.asset";
        const string RendererPath = "Assets/Downhill/Settings/DownhillURP_Renderer.asset";

        [MenuItem("DOWNHILL/Set Up Project")]
        public static void SetUp()
        {
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.productName = "DOWNHILL";
            PlayerSettings.companyName = "Andrei Kvasha";
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
            EnsureUrp();
            EnsureScene();
            AssetDatabase.SaveAssets();
            Debug.Log("DOWNHILL: project set up. Open Assets/Downhill/Scenes/Main.unity and press Play.");
        }

        static void EnsureUrp()
        {
            try
            {
                if (GraphicsSettings.defaultRenderPipeline is UniversalRenderPipelineAsset) return;
                Directory.CreateDirectory("Assets/Downhill/Settings");
                var rendererData = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(RendererPath);
                if (rendererData == null)
                {
                    rendererData = ScriptableObject.CreateInstance<UniversalRendererData>();
                    AssetDatabase.CreateAsset(rendererData, RendererPath);
                }
                var urp = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(UrpPath);
                if (urp == null)
                {
                    urp = UniversalRenderPipelineAsset.Create(rendererData);
                    AssetDatabase.CreateAsset(urp, UrpPath);
                }
                GraphicsSettings.defaultRenderPipeline = urp;
                for (int i = 0; i < QualitySettings.names.Length; i++)
                {
                    QualitySettings.SetQualityLevel(i, false);
                    QualitySettings.renderPipeline = urp;
                }
                Debug.Log("DOWNHILL: assigned URP asset " + UrpPath);
            }
            catch (Exception e)
            {
                // the game's shaders do not depend on the pipeline, so this is not fatal
                Debug.LogWarning("DOWNHILL: could not configure URP automatically: " + e.Message);
            }
        }

        static void EnsureScene()
        {
            if (!File.Exists(ScenePath))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(ScenePath));
                var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
                // the bootstrap builds everything at runtime; this object just makes it explicit
                new GameObject("DOWNHILL").AddComponent<DownhillGame>();
                EditorSceneManager.SaveScene(scene, ScenePath);
            }
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
        }

        [MenuItem("DOWNHILL/Build Windows")]
        public static void BuildWindows() => Build(BuildTarget.StandaloneWindows64, "Builds/Windows/DOWNHILL.exe");

        [MenuItem("DOWNHILL/Build Android")]
        public static void BuildAndroid() => Build(BuildTarget.Android, "Builds/Android/DOWNHILL.apk");

        [MenuItem("DOWNHILL/Build WebGL")]
        public static void BuildWebGL() => Build(BuildTarget.WebGL, "Builds/WebGL");

        static void Build(BuildTarget target, string output)
        {
            SetUp();
            var opts = new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = output,
                target = target,
                options = BuildOptions.None,
            };
            var report = BuildPipeline.BuildPlayer(opts);
            var s = report.summary;
            Debug.Log($"DOWNHILL build {s.result}: {s.outputPath}  {s.totalSize / (1024 * 1024)} MB, {s.totalErrors} errors, {s.totalTime}");
            if (Application.isBatchMode && s.result != BuildResult.Succeeded) EditorApplication.Exit(1);
        }
    }
}
