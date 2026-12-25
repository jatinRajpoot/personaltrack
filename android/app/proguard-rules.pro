-keepattributes *Annotation*
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Explicitly preserve Android entry points, widget provider, receivers, and job service
-keep public class com.personaltrack.app.PersonalTrackApp { *; }
-keep public class com.personaltrack.app.widget.TodayWidgetProvider { *; }
-keep public class com.personaltrack.app.notifications.BootReceiver { *; }
-keep public class com.personaltrack.app.notifications.ReminderReceiver { *; }
-keep public class com.personaltrack.app.notifications.BackgroundSyncService { *; }
-keepclassmembers class * extends android.appwidget.AppWidgetProvider {
    public void onUpdate(android.content.Context, android.appwidget.AppWidgetManager, int[]);
    public void onReceive(android.content.Context, android.content.Intent);
}
