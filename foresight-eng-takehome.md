## **Foresight Engineering Take-Home**

**In this problem**

* Background  
* Problem statement  
* Your task  
* Evaluation criteria  
* Submission

### **Background**

Imagine an HR/People platform that serves as the system of intelligence for a company's people. Companies use it to send offers, onboard and pay their employees, manage IT and application access, track and approve time off, expenses, and timesheets. The platform maintains the org chart, compensation, benefits, device fleets, work schedules, compliance, and more. Companies have internal policies for each of these functionalities to govern the way that their company runs.

There are time off policies, there are policies for which apps a user is allowed to access, there are expense policies. A company may have a vacation policy that applies just to executives. It may have compliance trainings that only apply to employees residing in California. It may pay global employees monthly while paying US employees bi-weekly. People with 5 year tenures might be eligible for a greater 401k match.

A repeated pattern arises across all of this information: a company has some policy that applies to workers based on the context of their employment or their personal information. We call these assignments of policies to employees "policy assignments."

### **Problem statement**

Employees can have many policy assignments. For example:

* **Time off policies:** Vacation, Sick, Maternity, etc  
* **Pay schedules:** weekly, bi-weekly, semi-monthly  
* **Work schedules:** which days/hours the employee works  
* **Shift policies:** overtime rules, physical clock-in locations  
* **Holiday calendar:** when the employee has off by default  
* **Benefit plans:** healthcare, retirement, commuter, gym stipend  
* **Application access:** which tools an employee can log into  
* **Compliance trainings:** Workplace harassment training, security training  
* **Manager:** who an employee reports to

Each feature has vastly different business logic, but all companies manage assignments based on the employees' information:

* **Employment type-based:** "Hourly US W-2 employees are subject to a specific shift tracking policy"  
* **Location-based:** "California-based employees must sign the CA Meal Break policy"  
* **Tenure-based:** "once an employee hits 2 years of tenure, they get moved to a more generous time-off policy"  
* **Department-based:** "Engineering team gets a monitor and keyboard stipend"  
* **Org-chart based:** "Managers must complete extra sexual harassment training"  
* **Manual:** "override the applicable rules and always pay this contractor monthly"

Relationships can have different cardinalities:

* **One-to-one / many-to-one:** an employee has exactly one manager, one pay schedule, one time-off policy per category (sick, vacation, etc). Many employees can point at the same manager, but an employee can't have two.  
* **Many-to-many:** an employee can have access to many apps, belong to many groups, and have many trainings to do; each of those is shared across many employees.

### **Your task**

Design a system that, at a minimum, lets a company:

1. **Define** assignment rules against the employee population: attribute-based, location-based, tenure-based, department-based, manual, etc.  
2. **Resolve** for any set of employees the full set of policies that apply on any given date, respecting cardinality constraints and resolving conflicts deterministically when multiple rules can apply for any number of policies.  
3. **Reconcile** correctly and efficiently when inputs change: an employee's attributes change (relocates, switches department, crosses a tenure threshold), a rule is edited, or a group's membership changes.

### **Evaluation criteria**

* **Correct resolution and reconciliation:** does the system have mechanisms to stay correct over time? Is conflict and priority resolution deterministic and explainable?  
* **User experience:** How can this feature be presented to non-engineer users? What does the initial setup look like as a company admin? When a user goes to onboard a new employee, how can it be made clear which policies get assigned? What about when a user changes an attribute that has downstream assignment implications?  
* **Architecture choice:** Choose infrastructure, tools, and patterns to store and run this that will elegantly represent the assignment relationships and scale well to its read/write patterns.  
* **Auditable:** can you answer "why does employee X have assignment Y as of date Z?" Are changes to rules and assignments tracked and logged?  
* **Developer experience:** is the system understandable? Are the right abstractions in place to make it delightful to work on and easy to extend?  
* **Clear communication:** can you communicate your system design and its tradeoffs well, in whichever form you choose?

### **Submission**

**Expected time:** about 5 to 6 hours.

Send one link to a GitHub repository (public, or private with access given to us). No zip files or PDF attachments. The repository must contain:

* **Working prototype:** TypeScript on Node or Bun, using Hono for the API (our preferred stack). It runs with one command, includes sample data, and the README says how to run it. At a minimum it covers task 2 (resolve the policies for an employee on a given date). Task 3 and the admin experience can be covered in the design.  
* **HLD:** the main components and how a change flows through them.  
* **LLD:** the database schema and the API endpoints (method, path, request and response).  
* **Architecture diagram.**  
* **Demo video:** a screen recording of the prototype running end to end on the sample data.  
* **Development recording:** a screen recording of the entire development, start to finish.

Share both videos as links in the README (for example Loom or Google Drive with access given to us).

Keep the design in the README or a docs folder, 5 pages at most. Anything beyond this is not needed and will not count toward the review.

Put your name in the README and send your resume with the link.

You may use AI tools. In the walkthrough interview you will run the prototype and explain your design and code, including anything an AI tool wrote.

