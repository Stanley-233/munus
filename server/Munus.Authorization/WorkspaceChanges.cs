using System.Threading.Channels;

namespace Munus.Authorization;

// A wake-up only. Every stream independently reads its authorized state from SQLite.
public sealed class WorkspaceChanges
{
    public sealed class NotifyAfterCommit;
    private readonly Dictionary<Guid, HashSet<ChannelWriter<bool>>> listeners = [];

    public IDisposable Listen(Guid workspaceId, ChannelWriter<bool> writer)
    {
        lock (listeners)
        {
            if (!listeners.TryGetValue(workspaceId, out var group)) listeners[workspaceId] = group = [];
            group.Add(writer);
        }
        return new Subscription(() =>
        {
            lock (listeners)
            {
                var group = listeners[workspaceId];
                group.Remove(writer);
                if (group.Count == 0) listeners.Remove(workspaceId);
            }
        });
    }

    internal void Wake(Guid workspaceId)
    {
        lock (listeners)
            if (listeners.TryGetValue(workspaceId, out var group))
                foreach (var writer in group) writer.TryWrite(true);
    }

    private sealed class Subscription(Action remove) : IDisposable
    {
        public void Dispose() => remove();
    }
}
