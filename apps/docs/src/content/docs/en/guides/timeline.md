---
title: Timeline
description: Show issues as bars over dates and drag them to change the schedule
---

The **Timeline** tab of a project shows issues as bars from their start date to their due date. Drag a bar to change its dates.

## Display

- **Filters**: Filter by **Issue type**, **Status**, **Category**, **Milestone**, and **Assignee**. **Not done** under status leaves out done issues. For category, only issues that have the selected category are shown. **Not set** for issue type, category, and milestone, and **Unassigned** for assignee, show only issues with no value (for category, issues with no categories at all). The person button next to assignee shows only issues assigned to you (press it again to turn it off). Only issues that match all the conditions are shown.
- **From**: Choose the first day to show. When you open the timeline, it starts from Monday of last week. **Today** starts the view from today, and the arrow buttons move the period backward and forward.
- **Scale**: Switch between **Day** (6 weeks) and **Week** (half a year).
- **Group by**: Choose **Assignee**, **Milestone**, or **None**. When grouped by assignee or milestone, each heading shows the number of shown issues as done / total. When grouped by milestone, a vertical line marks the release date.
- A vertical divider is drawn for each day. Weekends and Japanese holidays are shown in gray. Hover over a holiday's date to see the holiday's name (in Japanese).
- Issues with only a start date or only a due date are shown as a one-day bar, with a dotted edge on the side that has no date.
- Issues that ended before the first day shown (their due date, or their start date if there's no due date, is earlier) aren't shown, even if they aren't done. Move to an earlier period to see them. To check open issues that are past their due date, use **Overdue** for due date under **More filters** in the issue list.
- Issues with neither a start date nor a due date aren't shown on the timeline. If there are open issues like this, a message and a **View issues without dates in the list** link appear. The link opens the issue list filtered to issues without dates in a new tab (the timeline filters carry over). Enter the dates on the issue page.
- Up to 300 issues get rows. If there are more, the ones closest to the first day shown are shown, with a message saying so. Filter by assignee or milestone.

## Change dates

![Dragging the right end of a bar on the timeline to extend the due date by 2 days](/screens/timeline-drag.gif)

- Drag the middle of a bar to shift the start date and due date by the same number of days.
- Drag the left or right end of a bar to change the start date or the due date. The start date can't go past the due date. You can grab the end from just outside the bar, and hovering over a row shows a line at the ends. You can also stretch one-day bars and short bars in the week view. Issues with only a start date or only a due date can also be stretched from either end. The other end doesn't move, and the missing date is set to the day at that end.
- Rows are sorted by start date (or due date if there's no start date), earliest first. Changing dates doesn't reorder the rows right away. They're sorted by the new dates the next time you open the page.
- Press Esc while dragging to cancel.
- Only people who can edit issues can change dates ([Permissions](/en/reference/permissions/)). Viewers can't move bars. In archived projects, no one can.
