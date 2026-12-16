using UnityEngine;

namespace Downhill
{
    public sealed class Settings
    {
        public float sensitivity = 1;   // steering sensitivity (tilt / mouse)
        public bool retro = true;       // pixelated, dithered look
        public bool showDistance;
        public bool haptics = true;
        public bool invertSteer;

        const string Key = "downhill.settings.v2";

        public static Settings Load()
        {
            var s = new Settings();
            try
            {
                var json = PlayerPrefs.GetString(Key, "");
                if (!string.IsNullOrEmpty(json)) JsonUtility.FromJsonOverwrite(json, s);
            }
            catch { /* corrupt prefs: defaults */ }
            return s;
        }

        public void Save()
        {
            PlayerPrefs.SetString(Key, JsonUtility.ToJson(this));
            PlayerPrefs.Save();
        }

        public static int LoadBest() => PlayerPrefs.GetInt("downhill.best2", 0);

        public static void SaveBest(float m)
        {
            PlayerPrefs.SetInt("downhill.best2", Mathf.FloorToInt(m));
            PlayerPrefs.Save();
        }
    }
}
