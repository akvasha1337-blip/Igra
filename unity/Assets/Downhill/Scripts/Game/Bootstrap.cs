using UnityEngine;

namespace Downhill
{
    /// <summary>The whole game is built in code: entering Play mode in any scene starts it.</summary>
    static class Bootstrap
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Boot()
        {
            if (Object.FindFirstObjectByType<DownhillGame>() != null) return;
            // the scene's own cameras/lights are not used: the game draws everything itself
            foreach (var c in Object.FindObjectsByType<Camera>(FindObjectsSortMode.None)) c.gameObject.SetActive(false);
            foreach (var l in Object.FindObjectsByType<Light>(FindObjectsSortMode.None)) l.gameObject.SetActive(false);
            new GameObject("DOWNHILL").AddComponent<DownhillGame>();
        }
    }
}
